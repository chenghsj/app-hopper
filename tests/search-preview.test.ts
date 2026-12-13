import assert from "node:assert/strict";
import test from "node:test";
import createLoader, { type MockValue } from "./load-ts.ts";
import { findAll, renderer } from "./render-ui.ts";

const browser = { id: "search", appName: "Search", engine: "search", appPath: "/Applications/Search.app" };
const native = { app: "Search", pid: 20, id: 10, title: "Inbox", bundlePath: browser.appPath, space: 1 };
const inbox = { id: "old-id", title: "Inbox", url: "https://mail.test", workspace: "Work", workspaceId: "a" };
const other = {
  ...inbox,
  id: "old-other",
  title: "Calendar",
  url: "https://calendar.test",
  workspace: "Home",
  workspaceId: "b",
};
const cached = { id: "10", title: "Main", tabs: [other, inbox] };
const fresh = { ...inbox, id: "live-id" };

function previewFixture(cachedTabs = [cached], currentNative = native) {
  const load = createLoader({});
  const session = load("src/browsers/search-session.ts");
  const { createWindowSearch, emptyWindowData } = load("src/window-data.ts");
  const store = createWindowSearch({
    cache: {
      get: () =>
        JSON.stringify({
          ...emptyWindowData(),
          windows: [native],
          browserTabs: { search: cachedTabs },
          browserCounts: { search: { windows: 1, tabs: 2 } },
        }),
    },
  });
  assert.equal(store.getSnapshot().browserTabs.search, undefined);
  const root = renderer({
    ...store.getSnapshot(),
    windows: [currentNative],
    searchPreview: store.searchPreview,
    isFromCache: true,
  });
  root.render().props.onSearchTextChange("inbox");
  assert.equal(findAll(root.render(), (node) => node.props.title === "Switch to Tab").length, 0);
  root.render().props.onSearchTextChange("search");
  const target = findAll(root.render(), (node) => node.props.title === "Show Browser Tabs and Windows")[0].props.target;
  let error: Error | undefined;
  const focused: string[] = [];
  const view = renderer(
    {},
    {
      "./browsers/search-session": session,
      "./browsers/client": {
        focusBrowserTab: async (_browser, _window, tab) => focused.push(tab.id),
      },
      "@raycast/utils": {
        useCachedPromise: () => ({ data: [cached], isLoading: !error, error, revalidate() {} }),
      },
    },
    "src/browser-windows.tsx",
    "BrowserWindowsView",
    target.props,
  );
  const items = () => findAll(view.render(), (node) => node.type === view.ui.List.Item);
  const publish = (windows: MockValue[]) => session.rememberSearchTabs(windows, 0);
  return { view, items, publish, focused, session, fail: () => (error = new Error("Unavailable")) };
}

test("opening Search immediately shows searchable Space groups without expired IDs or actions, then switches using live IDs", async () => {
  const { view, items, publish, focused } = previewFixture();
  assert.deepEqual(
    items().map((row) => row.props.title),
    ["Calendar", "Inbox"],
  );
  assert.deepEqual(
    findAll(view.render(), (node) => node.type === view.ui.List.Section).map((node) => node.props.title),
    ["Home", "Work"],
  );
  assert.ok(items().every((row) => !row.props.actions && !row.props.id.includes("old-")));
  assert.equal(
    findAll(view.render(), (node) => node.type === view.ui.Action).length,
    0,
    "no fallback refresh on Enter",
  );
  view.render().props.onSearchTextChange("inbox");
  assert.equal(items().length, 1);
  view.render().props.onSelectionChange(items()[0].props.id);
  publish([{ ...cached, tabs: [fresh, { ...other, id: "live-other" }] }]);
  assert.equal(view.render().props.selectedItemId, "tab:10:live-id");
  assert.equal(items().length, 1);
  await findAll(items()[0], (node) => node.props.title === "Switch to Tab")[0].props.onAction();
  assert.deepEqual(focused, ["live-id"]);
  publish([]);
  assert.equal(items().length, 0);
});

test("Search drops previews on failure or session exit and excludes window-only rows and replaced processes", () => {
  const privateWindow = { ...cached, id: "11", tabs: [], windowOnlyPID: 20 };
  const failed = previewFixture([cached, privateWindow]);
  assert.equal(failed.items().length, 2);
  failed.fail();
  assert.equal(failed.items().length, 0);
  assert.ok(findAll(failed.view.render(), (node) => node.props.title === "Failed to Load Browser Windows").length);
  const ended = previewFixture();
  ended.session.endSearchSession();
  assert.equal(ended.items().length, 0);
  assert.equal(previewFixture([cached], { ...native, pid: 21 }).items().length, 0);
});

test("a preview selection cannot move to another Space, an ambiguous tab or a later replacement", () => {
  for (const tabs of [[{ ...fresh, workspaceId: "other" }], [fresh, { ...fresh, id: "duplicate" }]]) {
    const { view, items, publish } = previewFixture();
    view.render().props.onSelectionChange(items()[1].props.id);
    publish([{ ...cached, tabs }]);
    assert.equal(view.render().props.selectedItemId, undefined);
    publish([{ ...cached, tabs: [fresh] }]);
    assert.equal(view.render().props.selectedItemId, undefined);
  }
});

test("multiple cached Search windows have no navigation or focus actions until the live list arrives", () => {
  const window = { ...cached, tabs: [{ ...inbox, workspace: undefined, workspaceId: undefined }] };
  const { createBrowserSnapshot } = createLoader({})("src/browsers/snapshot.ts");
  const view = renderer(
    {},
    { "@raycast/utils": { useCachedPromise: () => ({ isLoading: true, revalidate() {} }) } },
    "src/browser-windows.tsx",
    "BrowserWindowsView",
    { browser, initialSnapshot: createBrowserSnapshot(browser), initialPreview: [window, { ...window, id: "11" }] },
  );
  for (const query of ["", "inbox", "main"]) {
    view.render().props.onSearchTextChange(query);
    const rows = findAll(view.render(), (node) => node.type === view.ui.List.Item);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => !row.props.actions));
  }
});

test("matching Search scans from desktop and browser share one request despite path defaults and property order", async () => {
  let calls = 0;
  const { getBrowserWindows } = createLoader({
    "./native": {
      getNativeBrowserWindows: async () => {
        calls++;
        return [];
      },
    },
  })("src/browsers/client.ts");
  const root = { ...browser, appPath: undefined };
  const frame = { x: 1, y: 2, w: 3, h: 4 };
  await Promise.all([
    getBrowserWindows(root, [{ ...native, frame }]),
    getBrowserWindows(browser, [{ frame: { w: 3, h: 4, x: 1, y: 2 }, ...native }]),
  ]);
  assert.equal(calls, 1);
  await Promise.all([
    getBrowserWindows(root, [native]),
    getBrowserWindows(browser, [{ ...native, pid: 21 }]),
    getBrowserWindows(browser, [{ ...native, isHidden: true }]),
    getBrowserWindows(browser, [{ ...native, title: "New" }]),
    getBrowserWindows({ ...browser, appPath: "/Other.app" }, [{ ...native, bundlePath: "/Other.app" }]),
  ]);
  assert.equal(calls, 6);
});
