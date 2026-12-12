import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import type { MockModules } from "./load-ts.ts";
import { findAll, renderer } from "./render-ui.ts";
import { appWindowsHarness } from "./window-search-harness.ts";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const browser = { id: "chrome", appName: "Google Chrome", engine: "chromium" };
const window = { id: "10", title: "Work", tabs: [{ id: "1", title: "Old tab", url: "" }] };

function watcher() {
  let stops = 0;
  const children: (EventEmitter & { stdout: PassThrough })[] = [];
  const mocks: MockModules = {
    "@raycast/api": { Cache: class {}, environment: { supportPath: "/test" } },
    "./swift-package": {
      getNativeExecutable: async () => "app-hopper-native",
      nativeHelperArguments: (name) => [name],
    },
    "node:child_process": {
      spawn: (_binary, args) => {
        assert.deepEqual(args, ["macos-visibility"]);
        const child = Object.assign(new EventEmitter(), {
          stdout: new PassThrough(),
          stdin: new PassThrough(),
          kill: () => stops++,
        });
        children.push(child);
        return child;
      },
    },
  };
  return { mocks, children, show: () => children.at(-1)!.stdout.write("shown\n"), stops: () => stops };
}

test("reopening a mounted command updates the app list without manual Refresh and preserves the query", async () => {
  const watch = watcher();
  let name = "Old Editor";
  let refreshes = 0;
  const view = renderer(
    {},
    {
      ...watch.mocks,
      "./use-window-search": {
        useWindowSearch: () => ({
          windows: [{ id: 10, pid: 1, app: name, title: "Document" }],
          metadataByPid: {},
          browserCounts: {},
          browserTabs: {},
          axWindowsByPid: {},
          refreshWindows() {
            name = "New Editor";
            refreshes++;
          },
        }),
      },
    },
  );
  view.render().props.onSearchTextChange("editor");
  const titles = () => findAll(view.render(), (node) => node.type === view.ui.List.Item).map((row) => row.props.title);
  assert.deepEqual(titles(), ["Old Editor"]);
  await tick();
  watch.show();
  assert.deepEqual(titles(), ["New Editor"]);
  assert.equal(view.render().props.searchText, "editor");
  assert.equal(refreshes, 1);
  view.unmount();
  watch.show();
  assert.equal(refreshes, 1);
  assert.equal(watch.stops(), 1);
});

for (const name of ["BrowserWindowsView", "BrowserTabsView"]) {
  test(`${name} refreshes visible tabs when Raycast reappears`, async () => {
    const watch = watcher();
    let current = window;
    const view = renderer(
      {},
      {
        ...watch.mocks,
        "@raycast/utils": {
          useCachedPromise: () => ({
            data: name === "BrowserTabsView" ? current : [current],
            revalidate: () => {
              current = { ...window, tabs: [{ ...window.tabs[0], title: "New tab" }] };
            },
          }),
        },
      },
      "src/browser-windows.tsx",
      name,
      { browser, window },
    );
    const title = () => findAll(view.render(), (node) => node.type === view.ui.List.Item)[0].props.title;
    assert.equal(title(), "Old tab");
    await tick();
    watch.show();
    assert.equal(title(), "New tab");
    view.unmount();
  });
}

for (const name of ["AppWindowsView", "AXWindowsView"]) {
  test(`${name} rechecks a cached seed and a reopened panel without a second root scan`, async () => {
    const watch = watcher();
    const initial = { pid: 42, index: 1, id: 22, title: "Cached", app: "Editor" };
    let requests = 0;
    let rootRefreshes = 0;
    const load = async () => [{ ...initial, title: `Live ${++requests}` }];
    const harness = appWindowsHarness(name, {
      ...watch.mocks,
      "./windows": { queryWindows: load, queryAXWindows: load },
    });
    const props = {
      app: { id: "editor", name: "Editor", pids: [42], windows: [initial] },
      windows: [initial],
      revalidateOnMount: true,
      onRefresh: () => rootRefreshes++,
    };
    const title = () => findAll(harness.render(props), (node) => node.type === harness.ui.List.Item)[0].props.title;
    assert.equal(title(), "Cached");
    await tick();
    assert.equal(title(), "Live 1");
    watch.show();
    await tick();
    assert.equal(title(), "Live 2");
    assert.equal(rootRefreshes, 0);
    harness.unmount();
  });
}

test("a mounted view retries unexpected visibility exits with bounded backoff and cancels on unmount", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const watch = watcher();
  let refreshes = 0;
  const snapshot = { windows: [], metadataByPid: {}, browserCounts: {}, browserTabs: {}, axWindowsByPid: {} };
  const view = renderer(snapshot, {
    ...watch.mocks,
    "./use-window-search": { useWindowSearch: () => ({ ...snapshot, refreshWindows: () => refreshes++ }) },
  });
  view.render();
  await tick();
  const exit = async () => {
    watch.children.at(-1)!.emit("exit", 1);
    t.mock.timers.tick(10000);
    await tick();
  };
  await exit();
  assert.equal(watch.children.length, 2);
  watch.show();
  assert.equal(refreshes, 1);
  for (let i = 0; i < 6; i++) await exit();
  assert.equal(watch.children.length, 5, "a failing helper must not launch forever");
  view.unmount();
  const next = renderer(snapshot, watch.mocks);
  next.render();
  await tick();
  watch.children.at(-1)!.emit("exit", 1);
  next.unmount();
  t.mock.timers.tick(10000);
  await tick();
  assert.equal(watch.children.length, 6);
});
