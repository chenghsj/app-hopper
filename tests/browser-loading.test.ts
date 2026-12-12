import assert from "node:assert/strict";
import test from "node:test";
import createLoader, { type MockValue } from "./load-ts.ts";
import { renderer, findAll } from "./render-ui.ts";

const browser = { id: "chrome", appName: "Google Chrome", engine: "chromium" };
const native = { id: 10, pid: 20, app: browser.appName, title: "Work", "has-ax-reference": true };
const windows = [{ id: "10", title: "Work", tabs: [{ id: "10:ax:one", title: "Docs", url: "https://example.com" }] }];
const { createBrowserSnapshot } = createLoader({})("src/browsers/snapshot.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test("opening a browser shows root tabs immediately while its live query is pending", () => {
  const parent = renderer({
    windows: [native],
    metadataByPid: {},
    browserCounts: {},
    browserTabs: { chrome: windows },
    axWindowsByPid: {},
  });
  const target = findAll(parent.render(), (node) => node.props.title === "Show Browser Tabs and Windows")[0].props
    .target;
  let result: MockValue = undefined;
  let query: () => Promise<unknown>;
  const child = renderer(
    {},
    {
      "@raycast/utils": {
        useCachedPromise: (load, args, options) => {
          query = () => load(...args);
          return { data: result === undefined ? options.initialData : result, isLoading: true, revalidate: query };
        },
      },
      "./browsers/client": { getBrowserWindows: async () => new Promise(() => {}) },
    },
    "src/browser-windows.tsx",
    "BrowserWindowsView",
    target.props,
  );
  const tree = child.render();
  void query!();
  assert.deepEqual(
    findAll(tree, (node) => node.type === child.ui.List.Item).map((row) => row.props.title),
    ["Docs"],
  );
  result = [];
  assert.equal(
    findAll(child.render(), (node) => node.type === child.ui.List.Item).length,
    0,
    "a completed empty response replaces the seed",
  );
  parent.render().props.onSearchTextChange("docs");
  const searchTarget = findAll(parent.render(), (node) => node.props.title === "Show Browser Tabs and Windows")[0].props
    .target;
  assert.equal(
    searchTarget.props.initialSnapshot.windows,
    windows,
    "content search navigation also carries known tabs",
  );
});

test("root and browser navigation share an identical in-flight query but later refreshes read live tabs", async () => {
  let calls = 0;
  let pending = deferred<MockValue[]>();
  const { getBrowserWindows } = createLoader({
    "./native": {
      getNativeBrowserWindows: () => {
        calls++;
        return pending.promise;
      },
    },
  })("src/browsers/client.ts");
  const root = getBrowserWindows(browser, [native]);
  const child = getBrowserWindows(browser, [{ ...native }]);
  assert.equal(calls, 1, "opening the browser must not queue a duplicate tab scan");
  pending.resolve(windows);
  assert.deepEqual(await root, await child);
  pending = deferred<MockValue[]>();
  const refresh = getBrowserWindows(browser, [native]);
  assert.equal(calls, 2, "completed queries must not hide tab changes behind a time cache");
  pending.resolve([]);
  assert.deepEqual(await refresh, []);
});

test("concurrent live refreshes share native discovery until the last caller leaves", async () => {
  const scans: { signal: AbortSignal; pending: ReturnType<typeof deferred<MockValue[]>> }[] = [];
  let tabReads = 0;
  const { getBrowserWindows } = createLoader({
    "../windows": {
      queryWindows: (signal: AbortSignal) => {
        const pending = deferred<MockValue[]>();
        scans.push({ signal, pending });
        return pending.promise;
      },
    },
    "./native": {
      getNativeBrowserWindows: async () => {
        tabReads++;
        return windows;
      },
    },
  })("src/browsers/client.ts");
  const first = new AbortController();
  const leaving = getBrowserWindows(browser, undefined, first.signal);
  const visible = getBrowserWindows(browser);
  const sibling = getBrowserWindows(browser);
  assert.equal(scans.length, 1);
  first.abort();
  await assert.rejects(leaving, { name: "AbortError" });
  assert.equal(scans[0].signal.aborted, false);
  scans[0].pending.resolve([native]);
  assert.deepEqual(await visible, await sibling);
  assert.equal(tabReads, 1);

  const last = new AbortController();
  const obsolete = getBrowserWindows(browser, undefined, last.signal);
  last.abort();
  const retry = getBrowserWindows(browser);
  await assert.rejects(obsolete, { name: "AbortError" });
  assert.equal(scans[1].signal.aborted, true);
  assert.equal(scans.length, 3, "completed and abandoned discovery must both be replaced immediately");
  scans[1].pending.resolve([]);
  scans[2].pending.resolve([native]);
  assert.equal((await retry)[0].tabs, windows[0].tabs);
  assert.equal(tabReads, 2);
});

test("native discovery stays scoped to the app path and skips an explicitly empty snapshot", async () => {
  const paths: string[] = [];
  const { getBrowserWindows } = createLoader({
    "../windows": {
      queryWindows: async (_signal, app) => {
        paths.push(app.appPath);
        return [];
      },
    },
    "./native": { getNativeBrowserWindows: async () => [] },
  })("src/browsers/client.ts");
  await Promise.all([
    getBrowserWindows({ ...browser, appPath: "/A.app" }),
    getBrowserWindows({ ...browser, appPath: "/B.app" }),
    getBrowserWindows(browser, []),
  ]);
  assert.deepEqual(paths, ["/A.app", "/B.app"]);
});

test("different native snapshots stay independent and failed queries can be retried", async () => {
  const requests: ReturnType<typeof deferred<MockValue[]>>[] = [];
  const { getBrowserWindows } = createLoader({
    "./native": {
      getNativeBrowserWindows: () => {
        const pending = deferred<MockValue[]>();
        requests.push(pending);
        return pending.promise;
      },
    },
  })("src/browsers/client.ts");
  const original = getBrowserWindows(browser, [native]);
  const changed = getBrowserWindows(browser, [{ ...native, pid: 21 }]);
  assert.equal(requests.length, 2);
  const failure = assert.rejects(original, /Unavailable/);
  requests[0].reject(new Error("Unavailable"));
  requests[1].resolve([]);
  await Promise.all([failure, changed]);
  const retry = getBrowserWindows(browser, [native]);
  assert.equal(requests.length, 3);
  requests[2].resolve(windows);
  assert.equal((await retry).length, 1);
});

test("shared browser scans stop only after their last consumer cancels and allow an immediate retry", async () => {
  const scans: { signal: AbortSignal; pending: ReturnType<typeof deferred<MockValue[]>> }[] = [];
  const { getBrowserWindows } = createLoader({
    "./native": {
      getNativeBrowserWindows: (_browser: MockValue, _windows: MockValue, signal: AbortSignal) => {
        assert(signal, "The shared scan must own its cancellation signal");
        const pending = deferred<MockValue[]>();
        signal.addEventListener("abort", () => pending.reject(signal.reason), { once: true });
        scans.push({ signal, pending });
        return pending.promise;
      },
    },
  })("src/browsers/client.ts");
  const rootAbort = new AbortController();
  const root = getBrowserWindows(browser, [native], rootAbort.signal);
  const child = getBrowserWindows(browser, [native]);
  const cancelled = assert.rejects(root, { name: "AbortError" });
  rootAbort.abort();
  await cancelled;
  assert.equal(scans.length, 1);
  assert.equal(scans[0].signal.aborted, false, "Navigation still needs the shared scan");
  scans[0].pending.resolve(windows);
  assert.equal((await child)[0].tabs, windows[0].tabs);

  const lastAbort = new AbortController();
  const obsolete = getBrowserWindows(browser, [native], lastAbort.signal);
  const stopped = assert.rejects(obsolete, { name: "AbortError" });
  lastAbort.abort();
  const retry = getBrowserWindows(browser, [native]);
  await stopped;
  assert.equal(scans[1].signal.aborted, true, "Stop work when no consumer remains");
  assert.equal(scans.length, 3, "A new request must not inherit the cancelled scan");
  scans[2].pending.resolve(windows);
  assert.equal((await retry)[0].tabs, windows[0].tabs);
});

test("browser navigation consumes its parent snapshot once and refreshes from live native data", async () => {
  const scans: MockValue[] = [];
  let refresh!: () => Promise<unknown>;
  const view = renderer(
    {},
    {
      "@raycast/utils": {
        useCachedPromise: (load, args, options) => {
          refresh = () => load(...args);
          return { data: options.initialData, isLoading: false, revalidate: refresh };
        },
      },
      "./browsers/client": {
        getBrowserWindows: async (_browser, nativeWindows) => {
          scans.push(nativeWindows);
          return windows;
        },
      },
    },
    "src/browser-windows.tsx",
    "BrowserWindowsView",
    { browser, initialSnapshot: createBrowserSnapshot(browser, { nativeWindows: [native], windows }) },
  );
  view.render();
  await refresh();
  await refresh();
  assert.deepEqual(scans, [[native], undefined]);
});

test("cached browser navigation and its nested tab refresh keep the selected installation path", async () => {
  const appPath = "/A/Firefox.app";
  const config = { id: "firefox", engine: "firefox", appName: "Firefox", appPath };
  const app = {
    id: "firefox",
    name: "Firefox",
    bundlePath: appPath,
    pids: [20],
    windows: [{ ...native, app: "Firefox" }],
  };
  const { getAppWindowEvidence } = createLoader({})("src/app-window-evidence.ts");
  const initialSnapshot = getAppWindowEvidence(app, {
    isFromCache: true,
    browserTabs: { firefox: windows },
    browserCounts: {},
    axWindowsByPid: {},
  }).browser.snapshot;
  assert.equal(initialSnapshot.nativeWindows, undefined);
  const paths: string[] = [];
  for (const name of ["BrowserWindowsView", "BrowserTabsView"]) {
    let refresh!: () => Promise<unknown>;
    const view = renderer(
      {},
      {
        "@raycast/utils": {
          useCachedPromise: (load, args, options) => {
            refresh = () => load(...args);
            return { data: options.initialData, isLoading: false, revalidate: refresh };
          },
        },
        "./browsers/client": {
          getBrowserWindows: async (target, seed) => {
            assert.equal(seed, undefined);
            paths.push(target.appPath);
            return windows;
          },
        },
      },
      "src/browser-windows.tsx",
      name,
      { browser: config, window: windows[0], initialSnapshot },
    );
    view.render();
    await refresh();
    await refresh();
    view.unmount();
  }
  assert.deepEqual(paths, [appPath, appPath, appPath, appPath]);
  assert.notEqual(initialSnapshot.key, createBrowserSnapshot({ ...config, appPath: "/B/Firefox.app" }).key);
});
