import { bundledSearchCompanion } from "../src/browsers/search-companion";
import { deferred } from "./deferred.ts";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import createLoader, { type MockValue } from "./load-ts.ts";

const browser = { id: "search", appName: "Search", appPath: "/Applications/Search.app", engine: "search" };
const owner = { pid: 11, launchedAt: 1200 };
const native = { app: "Search", title: "Inbox", pid: 11, id: 50, space: 2, frame: { x: 0, y: 0, w: 800, h: 600 } };
const session = "0123456789abcdef";
const inbox = { title: "Inbox", url: "https://mail.test/" };
const current = { ...inbox, id: "00000000-0000-4000-8000-000000000001", workspace: "Work" };
const parked = { ...current, id: "00000000-0000-4000-8000-000000000002", workspace: "Home" };
const win = { id: "50", title: "Inbox", currentTabCount: 1, tabs: [current, parked] };
const page = { ...inbox, browserProcess: owner, windowId: 4, id: 7, index: 0 };

function fixture() {
  const calls: MockValue[] = [];
  const state = {
    rows: [page],
    windows: [win],
    connected: true,
    fail: false,
    raiseFails: false,
    reply: "ok",
    wakeMs: 0,
  };
  const load = createLoader({
    "../windows": {
      focusNativeWindowById: async (id, pid, app) => {
        calls.push(["raise", id, pid, app]);
        if (state.raiseFails) throw new Error("Window did not become focused");
      },
    },
    "node:fs/promises": { readdir: async () => (state.connected ? [session + ".sock", "invalid.sock"] : []) },
    "./bridge-request": {
      bridgeRequest: async (_directory, label, connection, req, _signal, timeout) => {
        assert.equal(label, "Search");
        assert.equal(connection, session);
        if (req.command === "list") {
          if (state.wakeMs > timeout) throw new Error("Search bridge timed out");
          if (!state.connected) throw new Error("disconnected");
          return state.rows;
        }
        calls.push(req);
        if (state.fail) throw new Error("disconnected");
        return true;
      },
    },
    "../helpers/browser-helper": {
      runBrowserHelper: async (_name, args) => {
        if (args[0] === "list") return JSON.stringify(state.windows);
        calls.push(args);
        return state.reply;
      },
    },
  });
  const api = load("src/browsers/native.ts");
  const list = (wins = [native]) => api.getNativeBrowserWindows(browser, wins);
  const focus = (id: string, wid = "50") => api.focusNativeBrowserTab(browser, wid, id, "Inbox");
  return { load, list, focus, calls, state };
}

test("Search keeps identical parked tabs on verified Swift handles until their Space is active", async () => {
  const { list, focus, calls, state } = fixture();
  const [window] = await list();
  assert.equal(window.space, 2);
  const direct = "search-bridge:" + session + ":4:7";
  assert.deepEqual(window.tabs, [{ ...current, id: direct }, parked]);
  await assert.rejects(focus(direct, "51"), /expired/);
  await focus(direct);
  await focus(parked.id);
  assert.deepEqual(calls, [
    { command: "focus", windowId: 4, tabId: 7, url: inbox.url },
    ["raise", 50, 11, browser],
    ["focus", "Search", "50", parked.id, "Inbox", "prepare-bridge"],
  ]);
  state.fail = true;
  await assert.rejects(focus(direct), /Refresh/);
  assert.equal(calls.length, 4, "a failed focus must never be replayed through Accessibility");
  state.connected = false;
  assert.deepEqual((await list())[0].tabs, win.tabs);
  await assert.rejects(focus(direct), /expired/);
});

test("Search keeps a background companion that wakes during the native scan and skips an already selected tab", async () => {
  const { list, focus, calls, state } = fixture();
  state.wakeMs = 400;
  const [window] = await list();
  assert.equal(window.browserProcess?.pid, owner.pid);
  await focus(parked.id);
  assert.deepEqual(calls, [["focus", "Search", "50", parked.id, "Inbox", "prepare-bridge"]]);
});

test("Search selects the newly exposed Space's live tab before raising the native window", async () => {
  const { list, focus, calls, state } = fixture();
  await list();
  const prior = { ...page, title: "Last selected", url: "https://news.test/", id: 25 };
  const target = { ...page, id: 28, index: 1 };
  state.rows = [prior, target];
  state.reply = JSON.stringify({ urls: [prior.url, target.url], index: 1 });
  await focus(parked.id);
  assert.deepEqual(calls, [
    ["focus", "Search", "50", parked.id, "Inbox", "prepare-bridge"],
    { command: "focus", windowId: 4, tabId: 28, url: inbox.url },
    ["raise", 50, 11, browser],
  ]);
});

test("Search never raises or replays a prepared Space if its live row or owner changed", async () => {
  const { list, focus, calls, state } = fixture();
  await list();
  state.reply = JSON.stringify({ urls: [inbox.url], index: 0 });
  for (const row of [
    { ...page, windowId: 9 },
    { ...page, browserProcess: { ...owner, launchedAt: 2222 } },
    { ...page, url: "https://elsewhere.test/" },
  ]) {
    state.rows = [row];
    calls.length = 0;
    await assert.rejects(focus(parked.id), /expired/);
    assert.deepEqual(calls, [["focus", "Search", "50", parked.id, "Inbox", "prepare-bridge"]]);
  }
  state.rows = [{ ...page, id: 21 }];
  state.fail = true;
  calls.length = 0;
  await assert.rejects(focus(parked.id), /Refresh/);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].tabId, 21);
});

test("Search checks duplicate addresses against the original title before selecting a newly exposed tab", async () => {
  const { list, focus, calls, state } = fixture();
  await list();
  const second = { ...page, id: 29, index: 1 };
  state.reply = JSON.stringify({ urls: [inbox.url, inbox.url], index: 1 });
  for (const rows of [
    [page, { ...second, title: "Other" }],
    [page, second],
  ]) {
    state.rows = rows;
    await assert.rejects(focus(parked.id), /expired/);
  }
  assert.equal(calls.length, 2);
  state.rows = [{ ...page, title: "Other" }, second];
  await focus(parked.id);
  assert.equal(calls.at(-2).tabId, 29);
});

test("a lost port after the background Space switch leaves the window in the background", async () => {
  const { list, focus, calls, state } = fixture();
  await list();
  state.connected = false;
  state.reply = JSON.stringify({ urls: [inbox.url], index: 0 });
  await assert.rejects(focus(parked.id), /Refresh/);
  assert.deepEqual(calls, [["focus", "Search", "50", parked.id, "Inbox", "prepare-bridge"]]);
});

test("Search waits for the native window on another desktop before closing Raycast", async () => {
  const { load, list, calls, state } = fixture();
  const { switchBrowserTab } = createLoader({
    "./browsers/client": load("src/browsers/client.ts"),
    "./firefox-integration": {},
    "@raycast/api": { PopToRootType: { Immediate: "immediate" }, closeMainWindow: async () => calls.push("close") },
    "@raycast/utils": { showFailureToast: async (error) => calls.push(error.message) },
  })("src/browser-windows.tsx");
  const [window] = await list();
  for (const fail of [false, true]) {
    calls.length = 0;
    state.raiseFails = fail;
    await switchBrowserTab(browser, window, window.tabs[0]);
    assert.deepEqual(calls, [
      { command: "focus", windowId: 4, tabId: 7, url: inbox.url },
      ["raise", 50, 11, browser],
      fail ? "Window did not become focused" : "close",
    ]);
  }
});

test("Search rejects ambiguous ownership, mismatched processes, reordered pages and malformed bridge IDs", async () => {
  const { list, state } = fixture();
  for (const rows of [
    [{ ...page, browserProcess: { ...owner, pid: 12 } }],
    [{ ...page, url: "https://other.test" }],
    [{ ...page, id: -1 }],
    [page, { ...page, id: 8, windowId: 9 }],
    [page, page],
  ]) {
    state.rows = rows;
    assert.deepEqual((await list())[0].tabs, win.tabs);
  }
  state.rows = [page];
  state.windows = [win, { ...win, id: "51" }];
  const windows = await list([native, { ...native, id: 51 }]);
  assert.deepEqual(
    windows.map((w: MockValue) => w.tabs),
    [win.tabs, win.tabs],
  );
  state.windows = [{ ...win, currentTabCount: 2, tabs: [current, { ...current, url: "https://other.test/" }] }];
  state.rows = [
    { ...page, index: 1 },
    { ...page, id: 8, url: "https://other.test/" },
  ];
  assert.deepEqual((await list())[0].tabs, state.windows[0].tabs);
});

test("an immediate Raycast restart keeps live Search actions while the desktop waits for all Spaces", async () => {
  const { load, focus, calls } = fixture();
  const sessionState = load("src/browsers/search-session.ts");
  let finish!: (result: MockValue) => void;
  const complete = new Promise((resolve) => {
    finish = resolve;
  });
  let task!: Promise<unknown>;
  const hook = createLoader({
    "./browsers/client": { getBrowserWindows: () => complete },
    "./browsers/search-session": sessionState,
    "./browsers/search-snapshot": load("src/browsers/search-snapshot.ts"),
    react: {
      useRef: (value) => ({ current: value }),
      useCallback: (fn) => fn,
      useSyncExternalStore: (_subscribe, get) => get(),
      useEffect: () => {},
    },
    "@raycast/utils": {
      useCachedPromise: (fn, args, { abortable }) => {
        abortable.current = new AbortController();
        const first = fn(...args);
        abortable.current.abort();
        abortable.current = new AbortController();
        task = Promise.all([first, fn(...args)]);
        return { isLoading: true };
      },
    },
  })("src/use-browser-snapshot.ts");
  const seed = load("src/browsers/snapshot.ts").createBrowserSnapshot(browser);
  hook.useBrowserSnapshot(browser, seed, undefined, native);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sessionState.searchSessionSnapshot(), undefined);
  const early = sessionState.searchViewSnapshot()[0].tabs[0];
  await focus(early.id);
  assert.equal(calls[0].tabId, 7);
  assert.deepEqual(calls[1], ["raise", 50, 11, browser]);
  sessionState.rememberSearchTabs([win], 0);
  finish([win]);
  await task;
  assert.deepEqual(sessionState.searchViewSnapshot(), [win]);
  await assert.rejects(focus(early.id), /expired/);
});

test("Search uses the public companion when Automation is denied but leaves private-only windows alone", async () => {
  const { load } = fixture();
  const { attachSearchBridge } = load("src/browsers/search-bridge.ts");
  const unavailable = { id: "50", title: "Search", windowOnlyPID: 11, tabs: [] };
  const row = { browserProcess: owner, tabs: [inbox] };
  const merge = (window: MockValue) => attachSearchBridge([window], [native], [row], new Map())[0];
  assert.deepEqual(merge(unavailable), { id: "50", title: "Search", ...row });
  const hidden = { ...unavailable, noPublicTabs: true };
  assert.deepEqual(merge(hidden), hidden);
});

test("Search setup scopes the host to the unpacked folder and protects unrelated registrations and files", async (t) => {
  const home = await mkdtemp("/tmp/ah-search-");
  t.after(() => rm(home, { recursive: true, force: true }));
  const host = createLoader({
    "node:os": { homedir: () => home },
    "swift:../../swift/app-hopper-native": { helperExecutablePath: async () => "/a user's/helper" },
  })("src/browsers/search-integration.ts");
  const registration = path.join(
    home,
    "Library/Application Support/Google/Chrome/NativeMessagingHosts/app_hopper.search.json",
  );
  const bundled = await bundledSearchCompanion("assets");
  await host.installSearchHost(bundled);
  await host.installSearchHost(bundled);
  const body = await readFile(registration, "utf8");
  const manifest = JSON.parse(body);
  assert.deepEqual(manifest.allowed_origins, [
    "chrome-extension://" + host.searchExtensionId(await realpath(host.SEARCH_COMPANION)) + "/",
  ]);
  const launcher = await readFile(manifest.path, "utf8");
  assert.match(launcher, /search-bridge/);
  assert.match(launcher, /user'\\''s/);
  await writeFile(registration, "unrelated");
  await assert.rejects(host.installSearchHost(bundled), /Unmanaged/);
  await assert.rejects(
    host.removeSearchHost(async () => {}),
    /Unmanaged/,
  );
  assert.equal(await readFile(registration, "utf8"), "unrelated");
  await writeFile(registration, body);
  await writeFile(path.join(host.SEARCH_DIRECTORY, "keep"), "other");
  let disconnected = false;
  await host.removeSearchHost(async () => {
    disconnected = true;
    await assert.rejects(readFile(registration));
  });
  assert.equal(disconnected, true);
  assert.deepEqual(await readdir(host.SEARCH_DIRECTORY), ["keep"]);
});

test("bundled Search companion omits private data and credentials, verifies ownership and confirms activation", async () => {
  const manifest = JSON.parse(await readFile("assets/search-companion/manifest.json", "utf8"));
  assert.deepEqual(manifest.permissions, ["tabs", "nativeMessaging"]);
  assert.equal(manifest.incognito, "not_allowed");
  const worker = await readFile(path.join("assets/search-companion", manifest.background.service_worker), "utf8");
  const tab = { ...page, url: "https://user:secret@mail.test/", incognito: false, active: false };
  let receive!: (request: MockValue) => Promise<void>;
  let reply: MockValue;
  const actions: number[] = [];
  let active = false;
  const event = { addListener() {} };
  const port = {
    onDisconnect: event,
    onMessage: {
      addListener: (fn: typeof receive) => {
        receive = fn;
      },
    },
    postMessage: (message: MockValue) => {
      reply = message;
    },
  };
  const chrome = {
    runtime: {
      onStartup: event,
      onInstalled: event,
      connectNative: (name: string) => {
        assert.equal(name, "app_hopper.search");
        return port;
      },
    },
    tabs: {
      query: async () => [tab, { ...tab, id: 9, incognito: true }],
      get: async () => tab,
      update: async (id: number) => {
        actions.push(id);
        tab.active = active;
      },
    },
    windows: {
      update: async (id: number) => {
        actions.push(id);
      },
    },
  };
  vm.runInNewContext(worker, { chrome, URL });
  await receive({ requestId: "r", command: "list" });
  assert.equal(reply.requestId, "r");
  assert.equal(reply.data.length, 1);
  assert.equal(reply.data[0].url, inbox.url);
  const focus = { requestId: "f", command: "focus", windowId: 4, tabId: 7, url: inbox.url };
  for (const req of [
    { ...focus, windowId: 9 },
    { ...focus, url: "https://else.test/" },
  ]) {
    await receive(req);
    assert.match(reply.error, /changed/);
  }
  assert.equal(actions.length, 0);
  await receive(focus);
  assert.match(reply.error, /could not select/);
  active = true;
  await receive(focus);
  assert.equal(reply.data, true);
  assert.deepEqual(actions, [7, 4, 7, 4]);
});

test("a cold Search drill-down shares the root bridge read and exposes early actions only in the child", async () => {
  const bridge = deferred<(typeof page)[]>();
  const swift = deferred<string>();
  const requests: AbortSignal[] = [];
  let scans = 0;
  let child!: Promise<unknown>;
  const load = createLoader({
    "node:fs/promises": { readdir: async () => [session + ".sock"] },
    "./bridge-request": {
      bridgeRequest: async (_dir, _name, _port, command, signal) => {
        assert.equal(command.command, "list");
        requests.push(signal);
        return bridge.promise;
      },
    },
    "../helpers/browser-helper": {
      runBrowserHelper: async () => {
        scans++;
        return swift.promise;
      },
    },
    react: {
      useRef: (value) => ({ current: value }),
      useCallback: (fn) => fn,
      useSyncExternalStore: (_subscribe, get) => get(),
      useEffect: () => {},
    },
    "@raycast/utils": {
      useCachedPromise: (fn, args, { abortable }) => {
        abortable.current = new AbortController();
        child = fn(...args);
        return { isLoading: true };
      },
    },
  });
  const ownerWindow = { ...native, bundlePath: browser.appPath };
  const seed = load("src/browsers/snapshot.ts").createBrowserSnapshot(browser, { nativeWindows: [ownerWindow] });
  const state = load("src/browsers/search-session.ts");
  const root = new AbortController();
  const desktop = load("src/browsers/client.ts").getBrowserWindows(
    { ...browser, appPath: undefined },
    [ownerWindow],
    root.signal,
  );
  const cancelled = assert.rejects(desktop, { name: "AbortError" });
  load("src/use-browser-snapshot.ts").useBrowserSnapshot(browser, seed);
  await new Promise((resolve) => setImmediate(resolve));
  root.abort();
  await cancelled;
  assert.equal(scans, 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].aborted, false);
  bridge.resolve([page]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(state.searchViewSnapshot()[0].tabs[0].id, /^search-bridge:/);
  assert.equal(state.searchSessionSnapshot(), undefined);
  swift.resolve(JSON.stringify([win]));
  await child;
  assert.equal(state.searchViewSnapshot(), state.searchSessionSnapshot());
  assert.equal(state.searchSessionSnapshot()[0].tabs[1].workspace, "Home");
});

test("a late Search bridge reply cannot replace the next helper session's list", async () => {
  const previous = deferred<(typeof page)[]>();
  const replacement = deferred<(typeof page)[]>();
  let reads = 0;
  const load = createLoader({
    "node:fs/promises": { readdir: async () => [session + ".sock"] },
    "./bridge-request": { bridgeRequest: async () => (++reads === 1 ? previous : replacement).promise },
    "../helpers/browser-helper": { runBrowserHelper: async () => JSON.stringify([win]) },
  });
  const { getBrowserWindows } = load("src/browsers/client.ts");
  const state = load("src/browsers/search-session.ts");
  const old = assert.rejects(getBrowserWindows(browser, [native]), /expired/);
  await new Promise((resolve) => setImmediate(resolve));
  state.endSearchSession();
  const next = getBrowserWindows(browser, [native]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 2);
  replacement.resolve([{ ...page, id: 8 }]);
  const windows = await next;
  assert.match(windows[0].tabs[0].id, /:4:8$/);
  previous.resolve([page]);
  await old;
  assert.equal(state.searchSessionSnapshot(), windows);
});

test("the last Search reader cancels both scans and late replies cannot publish tabs", async () => {
  const bridge = deferred<(typeof page)[]>();
  const swift = deferred<string>();
  const signals: AbortSignal[] = [];
  const load = createLoader({
    "node:fs/promises": { readdir: async () => [session + ".sock"] },
    "./bridge-request": {
      bridgeRequest: async (_dir, _name, _port, _command, signal) => {
        signals.push(signal);
        return bridge.promise;
      },
    },
    "../helpers/browser-helper": {
      runBrowserHelper: async (_name, _args, signal) => {
        signals.push(signal);
        return swift.promise;
      },
    },
  });
  const { getBrowserWindows } = load("src/browsers/client.ts");
  const { withEarlySearchTabs } = load("src/browsers/search-snapshot.ts");
  const state = load("src/browsers/search-session.ts");
  const root = new AbortController();
  const child = new AbortController();
  const full = getBrowserWindows(browser, [native], child.signal);
  const waits = Promise.all([
    assert.rejects(getBrowserWindows(browser, [native], root.signal), { name: "AbortError" }),
    assert.rejects(withEarlySearchTabs(browser, native, full, child.signal), { name: "AbortError" }),
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(signals.length, 2);
  child.abort();
  assert(signals.every((signal) => !signal.aborted));
  root.abort();
  await waits;
  assert(signals.every((signal) => signal.aborted));
  bridge.resolve([page]);
  swift.resolve(JSON.stringify([win]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.searchViewSnapshot(), undefined);
  assert.equal(state.searchSessionSnapshot(), undefined);
});

test("a helper exit clears provisional Search actions without restarting or notifying the desktop", async () => {
  const { load, focus, calls } = fixture();
  const state = load("src/browsers/search-session.ts");
  const { withEarlySearchTabs } = load("src/browsers/search-snapshot.ts");
  const complete = deferred<(typeof win)[]>();
  let desktopEvents = 0;
  let viewEvents = 0;
  state.observeSearchSession(() => desktopEvents++);
  state.observeSearchView(() => viewEvents++);
  const task = withEarlySearchTabs(browser, native, complete.promise);
  await new Promise((resolve) => setImmediate(resolve));
  const early = state.searchViewSnapshot()[0].tabs[0];
  state.endSearchSession();
  assert.equal(state.searchViewSnapshot(), null);
  await assert.rejects(focus(early.id), /expired/);
  complete.reject(new Error("helper exited"));
  await assert.rejects(task, /helper exited/);
  assert.equal(viewEvents, 2);
  assert.equal(desktopEvents, 0);
  assert.deepEqual(calls, []);
});
