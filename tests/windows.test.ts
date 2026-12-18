import { deferred } from "./deferred.ts";
import { summarizeBrowserWindows } from "../src/browsers/snapshot";
import { desktopQueries } from "./desktop-queries.ts";
import type { MockValue, MockModules } from "./load-ts.ts";
import { renderer, findAll, type TestNode } from "./render-ui.ts";
import assert from "node:assert/strict";
import test from "node:test";
import createLoader from "./load-ts.ts";
import { appWindowsHarness } from "./window-search-harness.ts";

function modules(extra: MockModules = {}) {
  const load = createLoader({
    "swift:../../swift/app-hopper-native": { helperExecutablePath: async () => "/mock/native-package" },
    "../helpers/browser-helper": {
      runBrowserHelper: (...args) => load("src/helpers/native-helper.ts").runNativeHelper(...args),
    },
    "@raycast/api": { environment: { supportPath: "/mock" } },
    ...extra,
    "node:child_process": {
      ...extra["node:child_process"],
      execFile: (binary, rpcArgs, options, callback) => {
        const operation = extra["node:child_process"]?.execFile;
        if (typeof operation !== "function") throw new Error("Unexpected system operation");
        if (binary === "/mock/native-package") {
          assert.equal(rpcArgs[0], "runHelper");
          return operation(`${JSON.parse(rpcArgs[1])}-v1`, JSON.parse(rpcArgs[2]), options, callback);
        }
        return operation(binary, rpcArgs, options, callback);
      },
    },
  });
  return load;
}

const native = {
  id: 10,
  pid: 20,
  app: "Test",
  title: "Test",
  space: 1,
  frame: { x: 0, y: 0, w: 800, h: 600 },
  "has-ax-reference": true,
};
const ax = { pid: 20, index: 1, title: "Test", subrole: "AXStandardWindow" };
const app = { id: "test", name: "Test", windows: [native] };

function operations(overrides = {}) {
  const calls: MockValue[] = [];
  return {
    calls,
    queryWindows: async () => [native],
    queryAXWindows: async () => [ax],
    focusNativeWindowById: async () => {
      calls.push("native");
    },
    raiseAXWindow: async () => {
      calls.push("ax");
    },
    requestApplicationWindow: async () => {
      calls.push("reopen");
    },
    ...overrides,
  };
}

const { activateApplication, focusNativeWindow } = modules()("src/window-focus.ts");

for (const method of ["activateApplication", "focusNativeWindow"] as const) {
  test(`${method} sends the exact window and process to native focus without scanning every app first`, async () => {
    const calls: number[][] = [];
    const ops = operations({
      queryWindows: async () => assert.fail("A successful native focus must not scan every application's windows"),
      focusNativeWindowById: async (id: number, pid: number) => {
        calls.push([id, pid]);
      },
    });
    const result =
      method === "activateApplication" ? await activateApplication(app, ops) : await focusNativeWindow(native, ops);
    assert.equal(result, "focused");
    assert.deepEqual(calls, [[native.id, native.pid]]);
  });
}

test("a failed hidden window focus only rechecks the selected process before falling back", async () => {
  const hidden = { ...native, isHidden: true, space: 0 };
  const failure = new Error("No native focus");
  const queries: unknown[] = [];
  const ops = operations({
    focusNativeWindowById: async () => {
      throw failure;
    },
    queryWindows: async (_signal: AbortSignal | undefined, scope: unknown) => {
      queries.push(scope);
      return [hidden];
    },
  });
  assert.equal(await activateApplication({ ...app, windows: [hidden] }, ops), "focused");
  assert.deepEqual(ops.calls, ["ax"]);
  await assert.rejects(focusNativeWindow(hidden, ops), (error) => error === failure);
  assert.deepEqual(queries, [{ pids: [native.pid] }, { pids: [native.pid] }]);
});

test("applications without direct AX references recheck only the original window owners", async () => {
  const hidden = { ...native, "has-ax-reference": false, isHidden: true };
  const windows = [hidden, { ...hidden, id: 11 }, { ...hidden, id: 12, pid: 21 }];
  const ops = operations({
    queryWindows: async (_signal: AbortSignal | undefined, scope: unknown) => {
      assert.deepEqual(scope, { pids: [20, 21] });
      return [hidden];
    },
  });
  assert.equal(await activateApplication({ ...app, windows }, ops), "focused");
  assert.deepEqual(ops.calls, ["ax"]);
});

test("a single owner's recheck and Accessibility query start together and both finish before reopening", async () => {
  const closed = { ...native, "has-ax-reference": false, space: 0 };
  const events: string[] = [];
  const pause = () => new Promise((resolve) => setTimeout(resolve, 10));
  const ops = operations({
    queryWindows: async () => {
      events.push("recheck started");
      await pause();
      events.push("recheck finished");
      return [closed];
    },
    queryAXWindows: async (pid: number) => {
      assert.equal(pid, closed.pid);
      events.push("ax started");
      await pause();
      await pause();
      events.push("ax finished");
      return [];
    },
    requestApplicationWindow: async () => {
      events.push("reopen");
    },
  });
  assert.equal(await activateApplication({ ...app, windows: [closed] }, ops), "focused");
  assert.deepEqual(events.slice(0, 2).sort(), ["ax started", "recheck started"]);
  assert.deepEqual(events.slice(2), ["recheck finished", "ax finished", "reopen"]);
});

test("several owners keep the Accessibility query after the recheck, for the surviving window's process", async () => {
  const closed = { ...native, "has-ax-reference": false, space: 0 };
  const events: string[] = [];
  const ops = operations({
    queryWindows: async () => {
      events.push("recheck");
      return [{ ...closed, id: 12, pid: 21 }];
    },
    queryAXWindows: async (pid: number) => {
      events.push(`ax ${pid}`);
      return [ax];
    },
  });
  const windows = [closed, { ...closed, id: 12, pid: 21 }];
  assert.equal(await activateApplication({ ...app, windows }, ops), "focused");
  assert.deepEqual(events, ["recheck", "ax 21"]);
});

test("an Accessibility failure is ignored when the recheck finds the window gone", async () => {
  const closed = { ...native, "has-ax-reference": false, space: 0 };
  const ops = operations({
    queryWindows: async () => [],
    queryAXWindows: async () => {
      throw new Error("Permission denied");
    },
  });
  assert.equal(await activateApplication({ ...app, windows: [closed] }, ops), "missing");
  assert.deepEqual(ops.calls, []);
});

test("a reused window ID from another process is treated as missing", async () => {
  const ops = operations({
    queryWindows: async () => [{ ...native, pid: 99 }],
    focusNativeWindowById: async () => {
      throw new Error("Window no longer exists.");
    },
  });
  assert.equal(await focusNativeWindow(native, ops), "missing");
  assert.equal(await activateApplication(app, ops), "missing");
  assert.deepEqual(ops.calls, []);
});

test("focus failure detects a window that closed during the operation", async () => {
  const ops = operations({
    queryWindows: async () => [],
    focusNativeWindowById: async () => {
      throw new Error("Closed");
    },
  });
  assert.equal(await focusNativeWindow(native, ops), "missing");
});

test("a failed verification after focus failure preserves the original error", async () => {
  const failure = new Error("Focus failed");
  const ops = operations({
    queryWindows: async () => {
      throw new Error("Query failed");
    },
    focusNativeWindowById: async () => {
      throw failure;
    },
  });
  await assert.rejects(focusNativeWindow(native, ops), (error) => error === failure);
});

test("native focus succeeds without touching Accessibility or reopening", async () => {
  const ops = operations();
  assert.equal(await activateApplication(app, ops), "focused");
  assert.deepEqual(ops.calls, ["native"]);
});

test("failed native focus raises the accessible window without reopening", async () => {
  const ops = operations({
    focusNativeWindowById: async () => {
      throw new Error("No native focus");
    },
  });
  assert.equal(await activateApplication(app, ops), "focused");
  assert.deepEqual(ops.calls, ["ax"]);
});

test("Accessibility permission failure never authorizes reopening", async () => {
  const ops = operations({
    queryAXWindows: async () => {
      throw new Error("Permission denied");
    },
  });
  await assert.rejects(
    activateApplication(
      { ...app, windows: [{ ...native, "has-ax-reference": false }] },
      {
        ...ops,
        queryWindows: async () => [{ ...native, "has-ax-reference": false }],
      },
    ),
    /Permission denied/,
  );
  assert.deepEqual(ops.calls, []);
});

test("multiple accessible windows require selection; zero accessible windows allow reopening", async () => {
  for (const count of [0, 2]) {
    const ops = operations({
      queryWindows: async () => [{ ...native, "has-ax-reference": false }],
      queryAXWindows: async () => Array.from({ length: count }, () => ax),
    });
    assert.equal(
      await activateApplication({ ...app, windows: [{ ...native, "has-ax-reference": false }] }, ops),
      count === 0 ? "focused" : "multiple",
    );
    assert.deepEqual(ops.calls, count === 0 ? ["reopen"] : []);
  }
});

test("failure to raise an existing AX window does not fall through to reopening", async () => {
  const ops = operations({
    queryWindows: async () => [{ ...native, "has-ax-reference": false }],
    raiseAXWindow: async () => {
      throw new Error("Stale AX index");
    },
  });
  await assert.rejects(
    activateApplication({ ...app, windows: [{ ...native, "has-ax-reference": false }] }, ops),
    /Stale AX index/,
  );
  assert.deepEqual(ops.calls, []);
});

test("native counts and metadata appear before the single complete browser scan finishes", async () => {
  const { loadWindowData } = modules()("src/window-data.ts");
  const snapshots: MockValue[] = [];
  const pending = deferred<MockValue[]>();
  let reads = 0;
  const windows = [10, 11].map((id) => ({ ...native, id, app: "Google Chrome" }));
  const loading = loadWindowData((data: MockValue) => snapshots.push(data), {
    ...desktopQueries,
    queryDesktopSnapshot: async () => ({ windows, applications: [] }),
    getRunningApplicationMetadata: async () => ({ 20: { pid: 20, bundlePath: "/Chrome.app" } }),
    getBrowserWindows: () => {
      reads++;
      return pending.promise;
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(snapshots[0].windows, windows);
  assert.deepEqual(snapshots.at(-1).browserCounts.chrome, { windows: 2 });
  assert.equal(snapshots.at(-1).metadataByPid[20].bundlePath, "/Chrome.app");
  pending.resolve([{ id: "10", title: "Docs", tabs: [] }]);
  await loading;
  assert.equal(reads, 1);
  assert.deepEqual(snapshots.at(-1).browserCounts.chrome, { windows: 1, tabs: 0 });
});

test("browser tabs are cached in the root snapshot without blocking the initial list", async () => {
  const { loadWindowData } = modules()("src/window-data.ts");
  const snapshots: MockValue[] = [];
  const tabs = [{ id: "10:0", title: "Docs", url: "https://example.com/docs" }];
  await loadWindowData((data: MockValue) => snapshots.push(data), {
    ...desktopQueries,
    queryDesktopSnapshot: async () => ({ windows: [{ ...native, app: "Google Chrome" }], applications: [] }),
    getBrowserWindows: async () => [{ id: "10", title: "Docs", tabs }],
  });
  assert.deepEqual(snapshots[0].browserTabs, {});
  assert.deepEqual(snapshots.at(-1).browserTabs.chrome[0].tabs, tabs);
  assert.deepEqual(snapshots.at(-1).browserCounts.chrome, { windows: 1, tabs: 1 });
});

test("AX fallback is queried for processes with any missing native reference", async () => {
  const { loadWindowData } = modules()("src/window-data.ts");
  const queried: number[] = [],
    snapshots: MockValue[] = [];
  await loadWindowData((data: MockValue) => snapshots.push(data), {
    ...desktopQueries,
    queryDesktopSnapshot: async () => ({
      windows: [
        native,
        { ...native, id: 11, "has-ax-reference": false },
        { ...native, id: 12, pid: 30, "has-ax-reference": false },
      ],
      applications: [],
    }),
    queryAXWindowsBatch: async (pids: number[]) => {
      queried.push(...pids);
      return { 20: [], 30: null };
    },
  });
  assert.deepEqual(queried, [20, 30]);
  assert.deepEqual(snapshots.at(-1).axWindowsByPid, { 20: [], 30: null });
});

test("Chromium counts use the same native Swift response as its tab list", async () => {
  const calls: MockValue[] = [];
  const axWindowsOutput = [
    {
      id: "10777",
      title: "Netflix",
      space: 3,
      tabs: [
        { id: "10777:0", title: "ChatGPT", url: "chatgpt.com" },
        { id: "10777:1", title: "Netflix", url: "https://www.netflix.com/browse" },
      ],
    },
  ];
  const { getNativeBrowserWindows } = modules({
    "node:fs": { existsSync: () => true },
    "node:child_process": {
      execFile: (bin, args, options, callback) => {
        calls.push({ bin, args, options });
        if (bin.endsWith("chromium-ax-v1") && args[0] === "list") {
          callback(null, JSON.stringify(axWindowsOutput), "");
          return;
        }
        callback(null, "[]", "");
      },
    },
  })("src/browsers/native.ts");

  const singleNative = [{ ...native, id: 10777, app: "Microsoft Edge", space: 3 }];
  assert.deepEqual(
    summarizeBrowserWindows(
      await getNativeBrowserWindows({ appName: "Microsoft Edge", engine: "chromium" }, singleNative),
    ),
    {
      windows: 1,
      tabs: 2,
    },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.timeout, 10000);
});

test("WebKit browsers (Safari and Orion) are registered and supported via webkit-ax helper", async () => {
  const calls: MockValue[] = [];
  const axWindowsOutput = [
    {
      id: "20400",
      title: "Apple",
      space: 2,
      tabs: [
        { id: "20400:0", title: "Apple", url: "https://www.apple.com" },
        { id: "20400:1", title: "WebKit", url: "https://webkit.org" },
      ],
    },
  ];
  const load = modules({
    "node:fs": { existsSync: () => true },
    "node:child_process": {
      execFile: (bin, args, options, callback) => {
        calls.push({ bin, args, options });
        if (bin.endsWith("macos-windows-v1") && args[0] === "list") {
          callback(
            null,
            JSON.stringify([
              {
                ...native,
                id: 20400,
                pid: 41234,
                app: "Safari",
                title: "Apple",
                space: 2,
                subrole: "AXStandardWindow",
              },
            ]),
            "",
          );
          return;
        }
        if (bin.endsWith("webkit-ax-v1") && args[0] === "list") {
          callback(null, JSON.stringify(axWindowsOutput), "");
          return;
        }
        if (bin.endsWith("webkit-ax-v1") && args[0] === "focus") {
          callback(null, "ok", "");
          return;
        }
        callback(null, "[]", "");
      },
    },
  });

  const registry = load("src/browsers/registry.ts");
  const client = load("src/browsers/client.ts");

  const safari = registry.getBrowserByAppName("Safari");
  const orion = registry.getBrowserByAppName("Orion");
  assert.equal(safari?.id, "safari");
  assert.equal(safari?.engine, "webkit");
  assert.equal(orion?.id, "orion");
  assert.equal(orion?.engine, "webkit");

  const singleNative = [{ ...native, id: 20400, pid: 41234, app: "Safari", space: 2 }];
  const windows = await client.getBrowserWindows(safari, singleNative);
  assert.deepEqual(summarizeBrowserWindows(windows), { windows: 1, tabs: 2 });
  assert.equal(windows.length, 1);
  assert.equal(windows[0].space, 2);
  assert.equal(windows[0].tabs.length, 2);

  calls.length = 0;
  await client.focusBrowserTab(safari, windows[0], windows[0].tabs[1]);
  assert(
    calls.some(
      ({ bin, args }) =>
        bin.endsWith("webkit-ax-v1") &&
        args[0] === "focus" &&
        args[1] === "Safari" &&
        args[2] === "20400" &&
        args[3] === "20400:1" &&
        args[4] === "WebKit" &&
        args.length === 5,
    ),
  );
});

test("AX subpage refresh updates its own snapshot and remains available when empty", async () => {
  let response = "3\x1fAXStandardWindow\x1fRenamed\x1e";
  let focused: MockValue;
  const harness = appWindowsHarness("AXWindowsView", {
    "swift:../../swift/app-hopper-native": { helperExecutablePath: async () => "/mock/native-package" },
    "./helpers/applescript": { runAppleScript: async () => response },
  });
  const props = {
    app,
    windows: [ax],
    onFocus: async (window: MockValue) => {
      focused = window;
    },
    onRefresh: () => {},
  };
  const render = () => harness.render(props);
  const find = (tree: TestNode, predicate: (node: TestNode) => boolean) => findAll(tree, predicate)[0];
  const action = (tree: TestNode, title: string) =>
    find(tree, (node) => node.type === harness.ui.Action && node.props.title === title);
  let tree = render();
  const firstRefresh = action(tree, "Refresh List").props.onAction();
  render();
  await firstRefresh;
  await new Promise((resolve) => setImmediate(resolve));
  tree = render();
  assert(find(tree, (node) => node.type === harness.ui.List.Item && node.props.title === "Renamed"));
  await action(tree, "Focus Window").props.onAction();
  assert.equal(focused.index, 3);
  response = "";
  await action(tree, "Refresh List").props.onAction();
  tree = render();
  assert(find(tree, (node) => node.type === harness.ui.List.EmptyView));
  assert(action(tree, "Refresh List"));
  harness.unmount();
});

test("off-space app records produce an app action that restores UI only after a successful empty AX query", async () => {
  const fallbackWindows = [101, 102].map((id) => ({
    ...native,
    id,
    app: "Fixture App",
    title: "",
    space: 0,
    bundlePath: "/Applications/Fixture App.app",
    localizedName: "Fixture App",
    "has-ax-reference": false,
  }));
  let snapshot: MockValue;
  await modules()("src/window-data.ts").loadWindowData(
    (value: MockValue) => {
      snapshot = value;
    },
    {
      ...desktopQueries,
      queryDesktopSnapshot: async () => ({ windows: fallbackWindows, applications: [] }),
    },
  );
  const ops = operations({
    queryWindows: async () => fallbackWindows,
    queryAXWindows: async () => {
      ops.calls.push("query-ax");
      return [];
    },
  });
  const view = renderer(snapshot, {
    "@raycast/api": {
      closeMainWindow: async () => {
        ops.calls.push("closed");
      },
      showToast: async () => {
        throw new Error("Unexpected failure toast");
      },
    },
    "./window-focus": { activateApplication: (group) => activateApplication(group, ops) },
  });
  const item = findAll(
    view.render(),
    (node) => node.type === view.ui.List.Item && node.props.title === "Fixture App",
  )[0];
  assert(item, "An app must remain in the root menu even though its CG windows are off-space and have no AX reference");
  assert.equal(item.props.subtitle, "");
  const action = findAll(item, (node) => node.type === view.ui.Action && node.props.title === "Show Application")[0];
  assert(action);
  await action.props.onAction();
  assert.deepEqual(ops.calls, ["query-ax", "reopen", "closed"]);
});
