import { desktopQueries } from "./desktop-queries.ts";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import createLoader, { type MockValue } from "./load-ts.ts";
import { findAll, renderer } from "./render-ui.ts";
import { browserSnapshotHarness, browserTabsHarness } from "./window-search-harness.ts";

const browser = { id: "search", appName: "Search", engine: "search" };
const native = { id: 21, pid: 12, app: "Search", localizedName: "Search", title: "Window", space: 1 };
const oldId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const newId = "bbbbbbbb-aaaa-cccc-dddd-eeeeeeeeeeee";
const rows = (id: string) => [
  { id: "21", title: "Window", tabs: [{ id, title: "Inbox", url: "https://example.org" }] },
];
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function fixture(t: test.TestContext, queryDesktopSnapshot = async () => ({ windows: [native], applications: [] })) {
  const commands: string[] = [];
  const children: MockValue[] = [];
  const load = createLoader({
    // These fixtures exercise only the Swift session. Never query a real
    // companion on the developer's Mac while waiting for a fake helper reply.
    "node:fs/promises": { readdir: async () => [] },
    "../windows": { queryWindows: async () => [native] },
    "./swift-package": { getNativeExecutable: async () => "/fixture/helper", nativeHelperArguments: () => [] },
    "node:child_process": {
      spawn: () => {
        const child: MockValue = new EventEmitter();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.stdin = new PassThrough();
        child.kill = () => child.emit("exit");
        child.stdin.on("data", (chunk: Buffer) => commands.push(JSON.parse(chunk.toString())[0]));
        children.push(child);
        return child;
      },
    },
  });
  const client = load("src/browsers/client.ts");
  const store = load("src/window-data.ts").createWindowSearch({
    queries: {
      ...desktopQueries,
      ...client,
      queryDesktopSnapshot,
    },
  });
  const unsubscribe = store.subscribe(() => {});
  t.after(() => {
    unsubscribe();
    children.forEach((child) => child.kill());
  });
  const refresh = (signal = new AbortController().signal) => store.load(signal);
  const reply = (value: unknown) => children.at(-1).stdout.write(JSON.stringify(value) + "\n");
  const current = () => store.getSnapshot().browserTabs.search?.[0]?.tabs[0]?.id;
  const focus = (id: string) => client.focusBrowserTab(browser, rows(id)[0], rows(id)[0].tabs[0]);
  async function start() {
    const loading = refresh();
    await tick();
    reply(rows(oldId));
    await loading;
    assert.equal(current(), oldId);
  }
  return { load, store, children, commands, refresh, reply, current, focus, start, unsubscribe };
}

test("Search removes expired actions during refresh and replaces them with one fresh list", async (t) => {
  const f = fixture(t);
  await f.start();
  const view = renderer({}, { "./use-window-search": { useWindowSearch: () => f.store.getSnapshot() } });
  t.after(() => view.unmount());
  view.render().props.onSearchTextChange("Inbox");
  const actions = () => findAll(view.render(), (node) => node.props.title === "Switch to Tab");
  assert.equal(actions().length, 1);
  const loading = f.refresh();
  await tick();
  f.children[0].emit("exit", 1);
  assert.equal(actions().length, 0, "remove the old action before the replacement replies");
  await tick();
  assert.deepEqual(f.commands, ["list", "list", "list"]);
  await assert.rejects(f.focus(oldId), /expired/);
  f.reply(rows(newId));
  await loading;
  assert.equal(f.current(), newId);
  assert.equal(actions().length, 1);
  await assert.rejects(f.focus(oldId), /expired/);
  assert.equal(f.commands.includes("focus"), false);
  const focus = f.focus(newId);
  await tick();
  f.reply("ok");
  await focus;
});

test("an idle Search exit refreshes mounted results once and stops if the replacement also exits", async (t) => {
  const f = fixture(t);
  await f.start();
  f.children[0].emit("exit", 1);
  assert.equal(f.current(), undefined);
  await tick();
  assert.deepEqual(f.commands, ["list", "list"]);
  f.children[1].emit("exit", 1);
  await tick();
  assert.equal(f.current(), undefined);
  await assert.rejects(f.focus(oldId), /expired/);
  assert.equal(f.children.length, 2);
});

test("a canceled Search refresh cannot restart the helper after the last view unmounts", async (t) => {
  const f = fixture(t);
  await f.start();
  const controller = new AbortController();
  const loading = f.refresh(controller.signal);
  await tick();
  f.unsubscribe();
  controller.abort();
  f.children[0].emit("exit", 1);
  await assert.rejects(loading, { name: "AbortError" });
  await tick();
  await assert.rejects(f.focus(oldId), /expired/);
  assert.equal(f.children.length, 1);
});

test("an interrupted Search focus is never replayed on the replacement process", async (t) => {
  const f = fixture(t);
  const loading = f.refresh();
  await tick();
  await assert.rejects(f.focus(oldId), /expired/);
  f.reply(rows(oldId));
  await loading;
  const switching = assert.rejects(f.focus(oldId), /session ended/);
  await tick();
  f.children[0].emit("exit", 1);
  await switching;
  await tick();
  assert.deepEqual(f.commands, ["list", "focus", "list"]);
  f.reply(rows(newId));
  await tick();
  assert.equal(f.current(), newId);
});

test("a temporary Search timeout preserves the current tab handles and the existing process", async (t) => {
  const f = fixture(t);
  await f.start();
  const loading = f.refresh();
  await tick();
  f.reply({ error: "Timed out", code: -1712 });
  await tick();
  assert.equal(f.current(), oldId);
  f.reply(rows(oldId));
  await loading;
  assert.equal(f.current(), oldId);
  assert.equal(f.children.length, 1);
});

test("mounted root, browser and nested tabs discard expired seeds and share the replacement", async (t) => {
  const f = fixture(t);
  await f.start();
  const mocks = {
    "./browsers/client": f.load("src/browsers/client.ts"),
    "./browsers/search-session": f.load("src/browsers/search-session.ts"),
    "@raycast/api": {
      Cache: class {
        values = new Map<string, string>();
        get(key: string) {
          return this.values.get(key);
        }
        set(key: string, value: string) {
          this.values.set(key, value);
        }
        subscribe() {
          return () => {};
        }
      },
    },
  };
  const snapshot = f.load("src/browsers/snapshot.ts").createBrowserSnapshot(browser, {
    nativeWindows: [native],
    windows: rows(oldId),
  });
  const windows = browserSnapshotHarness(mocks);
  const tabs = browserTabsHarness(mocks);
  t.after(() => {
    windows.unmount();
    tabs.unmount();
  });
  const list = () => windows.render(browser, snapshot);
  const nested = () => findAll(tabs.render(browser, rows(oldId)[0]), (node) => node.type === tabs.ui.List.Item);
  list();
  nested();
  await tick();
  f.reply(rows(oldId));
  await tick();
  assert.equal(list().data[0].tabs[0].id, oldId);
  assert.equal(nested()[0].props.id, oldId);
  const pending = list().revalidate();
  await tick();
  f.children[0].emit("exit", 1);
  await tick();
  assert.equal(list().data, undefined);
  assert.equal(nested().length, 0);
  assert.equal(f.current(), undefined);
  assert.equal(f.children.length, 2);
  assert.deepEqual(f.commands, ["list", "list", "list", "list"]);
  f.reply(rows(newId));
  await pending;
  await tick();
  assert.equal(f.current(), newId);
  assert.equal(list().data[0].tabs[0].id, newId);
  assert.equal(nested()[0].props.id, newId);
  windows.unmount();
  tabs.unmount();
  f.unsubscribe();
  f.children[1].emit("exit", 1);
  await tick();
  assert.equal(f.children.length, 2);
});

test("a Search helper which previously issued IDs still invalidates the root after an empty child scan", async (t) => {
  const f = fixture(t);
  await f.start();
  const child = f.load("src/browsers/client.ts").getBrowserWindows(browser, [native]);
  await tick();
  f.reply([]);
  await child;
  assert.equal(f.current(), undefined, "remove closed tabs even before the process exits");
  f.children[0].emit("exit", 1);
  assert.equal(f.current(), undefined);
  await tick();
  assert.deepEqual(f.commands, ["list", "list", "list"]);
  f.reply(rows(newId));
  await tick();
  assert.equal(f.current(), newId);
});

test("a child scan prunes only closed root actions and updates counts without another query", async (t) => {
  const f = fixture(t);
  const loading = f.refresh();
  await tick();
  f.reply([{ ...rows(oldId)[0], tabs: [...rows(oldId)[0].tabs, ...rows(newId)[0].tabs] }]);
  await loading;
  const child = f.load("src/browsers/client.ts").getBrowserWindows(browser, [native]);
  await tick();
  f.reply(rows(newId));
  await child;
  assert.equal(f.current(), newId);
  assert.deepEqual(f.store.getSnapshot().browserCounts.search, { windows: 1, tabs: 1 });
  assert.deepEqual(f.commands, ["list", "list"]);
});

test("a failed desktop refresh still recovers Search once for mounted subscribers", async (t) => {
  let rejectDesktop!: (error: Error) => void;
  let scans = 0;
  const f = fixture(t, async () => {
    if (++scans === 1) return { windows: [native], applications: [] };
    return new Promise<never>((_, reject) => {
      rejectDesktop = reject;
    });
  });
  await f.start();
  const loading = assert.rejects(f.refresh(), /desktop failed/);
  await tick();
  f.children[0].emit("exit", 1);
  rejectDesktop(new Error("desktop failed"));
  await loading;
  await tick();
  assert.deepEqual(f.commands, ["list", "list"]);
  f.reply(rows(newId));
  await tick();
  assert.equal(f.current(), newId);
});

test("a manual desktop failure cannot cancel Search recovery that has already started", async (t) => {
  let scans = 0;
  const f = fixture(t, async () => {
    if (++scans === 1) return { windows: [native], applications: [] };
    throw new Error("desktop failed");
  });
  await f.start();
  f.children[0].emit("exit", 1);
  await tick();
  assert.deepEqual(f.commands, ["list", "list"]);
  await assert.rejects(f.refresh(), /desktop failed/);
  f.reply(rows(newId));
  await tick();
  assert.equal(f.current(), newId);
  assert.deepEqual(f.commands, ["list", "list"], "reuse the pending recovery");
  await assert.rejects(f.focus(oldId), /expired/);
});

test("child navigation publishes the complete Search list to the root and mounted parent without extra reads", async (t) => {
  const f = fixture(t);
  const other = { ...rows("cccccccc-aaaa-cccc-dddd-eeeeeeeeeeee")[0], id: "22" };
  const initial = [...rows(oldId), other];
  const loading = f.refresh();
  await tick();
  f.reply(initial);
  await loading;
  const mocks = {
    "./browsers/client": f.load("src/browsers/client.ts"),
    "./browsers/search-session": f.load("src/browsers/search-session.ts"),
    "@raycast/api": {
      Cache: class {
        get() {}
        set() {}
        subscribe() {
          return () => {};
        }
      },
    },
  };
  const snapshot = f.load("src/browsers/snapshot.ts").createBrowserSnapshot(browser, { windows: initial });
  const parent = browserSnapshotHarness(mocks);
  const child = browserTabsHarness(mocks);
  t.after(() => {
    parent.unmount();
    child.unmount();
  });
  const list = () => parent.render(browser, snapshot);
  const nested = () => child.render(browser, initial[0]);
  const ids = (windows: typeof initial) => windows.flatMap((w) => w.tabs.map((tab) => tab.id));
  list();
  nested();
  await tick();
  f.reply(initial);
  await tick();
  assert.deepEqual(ids(list().data), ids(initial));
  const refresh = findAll(nested(), (node) => node.props.title === "Refresh List")[0].props.onAction();
  await tick();
  const next = [...rows(newId), other];
  f.reply(next);
  await refresh;
  await tick();
  assert.deepEqual(
    findAll(nested(), (node) => node.type === child.ui.List.Item).map((row) => row.props.id),
    [newId],
  );
  child.unmount();
  assert.deepEqual(ids(list().data), ids(next));
  assert.deepEqual(ids(f.store.getSnapshot().browserTabs.search), ids(next));
  assert.equal(f.store.getSnapshot().browserCounts.search.windows, 2);
  assert.deepEqual(f.commands, ["list", "list", "list"]);
  assert.equal(initial[0].tabs[0].id, oldId);
  await assert.rejects(f.focus(oldId), /expired/);
});

test("a child scan publishes additions even when none of the previous Search IDs expired", async (t) => {
  const f = fixture(t);
  await f.start();
  const scan = f.load("src/browsers/client.ts").getBrowserWindows(browser, [native]);
  await tick();
  f.reply([{ ...rows(oldId)[0], tabs: [...rows(oldId)[0].tabs, ...rows(newId)[0].tabs] }]);
  await scan;
  assert.equal(f.store.getSnapshot().browserCounts.search.tabs, 2);
  assert.equal(f.store.getSnapshot().browserTabs.search[0].tabs[1].id, newId);
});

test("a later desktop snapshot cannot restore tabs from a closed Search window", async (t) => {
  let id = native.id;
  const f = fixture(t, async () => ({ windows: [{ ...native, id }], applications: [] }));
  await f.start();
  id = 22;
  const loading = f.refresh();
  await tick();
  const beforeReply = f.current();
  f.reply([{ ...rows(newId)[0], id: String(id) }]);
  await loading;
  assert.equal(beforeReply, undefined);
  assert.equal(f.current(), newId);
});

test("a late desktop update keeps newer child tabs after the initial Search query completes", async (t) => {
  const load = createLoader({});
  const session = load("src/browsers/search-session.ts");
  let finish!: (order: number[]) => void;
  const store = load("src/window-data.ts").createWindowSearch({
    queries: {
      ...desktopQueries,
      queryDesktopSnapshot: async () => ({ windows: [native], applications: [] }),
      getApplicationOrder: () =>
        new Promise<number[]>((resolve) => {
          finish = resolve;
        }),
      getBrowserWindows: async () => {
        const initial = rows(oldId);
        session.rememberSearchTabs(initial, 0);
        return initial;
      },
    },
  });
  t.after(store.subscribe(() => {}));
  const loading = store.load(new AbortController().signal);
  await tick();
  session.rememberSearchTabs(rows(newId), 0);
  finish([native.pid]);
  await loading;
  assert.equal(store.getSnapshot().browserTabs.search[0].tabs[0].id, newId);
  assert.deepEqual(store.getSnapshot().applicationOrder, [native.pid]);
});

test("after a child refresh only vanished Search handles disappear from the parent list", async (t) => {
  const load = createLoader({});
  const session = load("src/browsers/search-session.ts");
  const second = { ...rows(newId)[0], id: "22" };
  const first = { ...rows(oldId)[0], tabs: [...rows(oldId)[0].tabs, { id: "still-live", title: "Docs", url: "" }] };
  const initial = [first, second];
  const snapshot = load("src/browsers/snapshot.ts").createBrowserSnapshot(browser, { windows: initial });
  const parent = browserSnapshotHarness({
    "./browsers/search-session": session,
    "./browsers/client": { getBrowserWindows: async () => initial },
    "@raycast/api": {
      Cache: class {
        get() {}
        set() {}
        subscribe() {
          return () => {};
        }
      },
    },
  });
  t.after(() => parent.unmount());
  const list = () => parent.render(browser, snapshot);
  session.rememberSearchTabs(initial, 0);
  list();
  await tick();
  session.rememberSearchTabs([{ ...first, tabs: first.tabs.slice(1) }, second], 0);
  assert.deepEqual(
    list().data?.map((w: typeof first) => w.tabs.map((tab) => tab.id)),
    [["still-live"], [newId]],
  );
  assert.equal(first.tabs.length, 2, "navigation seeds are immutable");
});
