import { desktopQueries } from "./desktop-queries.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import createLoader from "./load-ts.ts";
import { renderer, findAll } from "./render-ui.ts";

test("browser paths come from the running application and remain intact through navigation and tab search", () => {
  const bundlePath = "/Users/another-user/Applications/Google Chrome.app";
  const window = {
    id: 10,
    pid: 20,
    app: "Google Chrome",
    localizedName: "Google Chrome",
    title: "Work",
    bundlePath,
    space: 2,
    "has-ax-reference": true,
  };
  const browserWindow = {
    id: "10",
    title: "Work",
    space: 2,
    tabs: [{ id: "10:ax:one", title: "Unique page", url: "https://example.com" }],
  };
  const view = renderer({
    windows: [window],
    metadataByPid: {},
    applicationOrder: [20],
    browserCounts: { chrome: { windows: 1 } },
    browserTabs: { chrome: [browserWindow] },
    axWindowsByPid: {},
  });
  const target = findAll(view.render(), (node) => node.props.title === "Show Browser Tabs and Windows")[0].props.target;
  assert.equal(target.props.browser.appPath, bundlePath);
  const child = renderer(
    { browserWindows: [browserWindow] },
    {},
    "src/browser-windows.tsx",
    "BrowserWindowsView",
    target.props,
  );
  assert.equal(
    findAll(child.render(), (node) => node.type === child.ui.List.Item)[0].props.icon.value.fileIcon,
    bundlePath,
  );
  view.render().props.onSearchTextChange("Unique page");
  assert.equal(
    findAll(view.render(), (node) => node.type === view.ui.List.Item)[0].props.icon.value.fileIcon,
    bundlePath,
  );
});

test("unknown browser paths use a generic icon instead of assuming /Applications", () => {
  const { getBrowserByAppName } = createLoader({})("src/browsers/registry.ts");
  const { getBrowserTabProps } = createLoader({ "@raycast/api": { Icon: { Globe: "globe" } } })(
    "src/helpers/browser-tab-presentation.ts",
  );
  const browser = getBrowserByAppName("Google Chrome");
  assert.equal(browser.appPath, undefined);
  const props = getBrowserTabProps(
    browser,
    { id: "10", title: "Work", tabs: [] },
    { id: "one", title: "Page", url: "" },
  );
  assert.equal(props.icon.value, "globe");
  assert.equal(getBrowserByAppName("Google Chrome", "/Volumes/Apps/Chrome.app").appPath, "/Volumes/Apps/Chrome.app");
});

test("two Firefox installations keep distinct seed windows, counts and focus actions in root search", async (t) => {
  const load = createLoader({});
  const native = ["A", "B"].map((name, i) => ({
    app: "Firefox",
    localizedName: "Firefox",
    bundlePath: `/${name}/Firefox.app`,
    id: 21 + i,
    pid: 101 + i,
    title: "Firefox",
    space: i + 1,
  }));
  const windows = native.map((win, i) => ({
    id: String(win.id),
    title: "Firefox",
    tabs: [{ id: `${win.id}:ax:1`, title: `Only-${i}`, url: "https://example.org" }],
  }));
  const store = load("src/window-data.ts").createWindowSearch({
    queries: {
      ...desktopQueries,
      queryDesktopSnapshot: async () => ({ windows: native, applications: [] }),
      getBrowserWindows: async () => windows,
    },
  });
  await store.load(new AbortController().signal);
  const calls: [string, string][] = [];
  const view = renderer(store.getSnapshot(), {
    "./browsers/client": { focusBrowserTab: async (browser, window) => calls.push([browser.appPath, window.id]) },
  });
  t.after(() => view.unmount());
  const pushes = findAll(view.render(), (node) => node.props.title === "Show Browser Tabs and Windows");
  assert.equal(pushes.length, 2);
  for (const push of pushes) {
    const { browser, initialSnapshot } = push.props.target.props;
    const owner = native.find((win) => win.bundlePath === browser.appPath)!;
    assert.deepEqual(
      initialSnapshot.windows.map((win: { id: string }) => win.id),
      [String(owner.id)],
    );
    assert.deepEqual(initialSnapshot.summary, { windows: 1, tabs: 1 });
  }
  for (const [i, win] of native.entries()) {
    view.render().props.onSearchTextChange(`Only-${i}`);
    const tree = view.render();
    const matches = findAll(tree, (node) => node.type === view.ui.List.Item);
    assert.equal(matches.length, 1);
    tree.props.onSelectionChange(matches[0].props.id);
    await findAll(view.render(), (node) => node.props.title === "Switch to Tab")[0].props.onAction();
    assert.deepEqual(calls.at(-1), [win.bundlePath, String(win.id)]);
  }
});

test("each Search installation keeps only its own early and live tab actions in the drill-down", async (t) => {
  const load = createLoader({});
  const session = load("src/browsers/search-session.ts");
  const native = ["A", "B"].map((name, i) => ({
    app: "Search",
    bundlePath: `/${name}/Search.app`,
    id: 21 + i,
    pid: 101 + i,
    title: "Search",
  }));
  const windows = native.map((win) => ({
    id: String(win.id),
    title: win.title,
    tabs: [{ id: `tab-${win.id}`, title: `Only-${win.id}`, url: "https://example.org" }],
  }));
  const calls: string[] = [];
  const root = renderer({
    ...load("src/window-data.ts").emptyWindowData(),
    windows: native,
    browserTabs: { search: windows },
  });
  t.after(() => root.unmount());
  const pushes = findAll(root.render(), (node) => node.props.title === "Show Browser Tabs and Windows");
  assert.equal(pushes.length, 2);
  const views = pushes.map(({ props }) => {
    const target = props.target.props;
    const view = renderer(
      {},
      {
        "./browsers/search-session": session,
        "./browsers/client": { focusBrowserTab: async (browser, win) => calls.push(browser.appPath + ":" + win.id) },
        "@raycast/utils": {
          useCachedPromise: () => ({ data: windows, isLoading: false, revalidate() {} }),
        },
      },
      "src/browser-windows.tsx",
      "BrowserWindowsView",
      target,
    );
    t.after(() => view.unmount());
    const index = native.findIndex((win) => win.bundlePath === target.browser.appPath);
    const titles = () =>
      findAll(view.render(), (node) => node.type === view.ui.List.Item).map((row) => row.props.title);
    assert.deepEqual(titles(), [`Only-${native[index].id}`]);
    return { index, view, titles };
  });
  session.offerSearchTabs([windows[0]], 0, [native[0]]);
  for (const { index, titles } of views) assert.deepEqual(titles(), index === 0 ? ["Only-21"] : []);
  session.rememberSearchTabs(windows, 0, native);
  for (const { index, titles, view } of views) {
    assert.deepEqual(titles(), [`Only-${native[index].id}`]);
    await findAll(view.render(), (node) => node.props.title === "Switch to Tab")[0].props.onAction();
    assert.equal(calls.at(-1), native[index].bundlePath + ":" + native[index].id);
  }
  session.rememberSearchTabs([{ ...windows[0], browserProcess: { pid: 102, launchedAt: 1 } }], 0, native);
  for (const { titles } of views) assert.deepEqual(titles(), []);

  const scan = load("src/browsers/search-snapshot.ts").readSearchSnapshot;
  const added = { ...windows[0], id: "23", tabs: [{ ...windows[0].tabs[0], id: "tab-23", title: "New" }] };
  const refreshed = [{ ...native[0], id: 23 }, native[1]];
  await scan({ id: "search", appName: "Search", engine: "search" }, refreshed, async () => [...windows, added]);
  for (const { index, titles } of views) assert.deepEqual(titles(), index === 0 ? ["New"] : ["Only-22"]);

  // Reusing a closed ID in another process must not revive the old installation's ownership.
  const reused = { ...native[1], id: native[0].id };
  session.rememberSearchTabs([windows[0]], 0, [reused]);
  for (const { index, titles } of views) assert.deepEqual(titles(), index === 0 ? [] : ["Only-21"]);
  session.rememberSearchTabs(windows, 0, []);
  for (const { titles } of views) assert.deepEqual(titles(), []);
});

test("companion-only windows belong to the verified process and ambiguous rows are not duplicated", () => {
  const load = createLoader({});
  const { groupApplications } = load("src/app-groups.ts");
  const { searchApplications } = load("src/search-results.ts");
  const native = ["A", "B"].map((name, i) => ({
    app: "Firefox",
    bundlePath: `/${name}/Firefox.app`,
    pid: 101 + i,
    id: 21 + i,
    title: "Firefox",
  }));
  const apps = groupApplications(native, {});
  const session = { id: "session:1", title: "Inbox", tabs: [{ id: "session:11", title: "Inbox", url: "" }] };
  const results = searchApplications(
    apps,
    "inbox",
    {
      firefox: [
        { ...session, browserProcess: { pid: 102, launchedAt: 1000 } },
        { ...session, id: "unknown:1" },
      ],
    },
    {},
  );
  assert.deepEqual(
    results.map((r: { browser: { appPath: string }; window: { id: string } }) => [r.browser.appPath, r.window.id]),
    [["/B/Firefox.app", "session:1"]],
  );
});

test("refreshing a specific Firefox installation excludes other companion sessions, including when AX has no windows", async () => {
  const sessions = ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb", "cccccccccccccccc"];
  const appPath = "/A/Firefox.app";
  const native = { id: 21, pid: 101, bundlePath: appPath, app: "Firefox", title: "Inbox" };
  const load = createLoader({
    "node:fs/promises": { readdir: async () => sessions.map((id) => id + ".sock") },
    "node:net": {
      createConnection: (path: string) => {
        const index = sessions.findIndex((id) => path.endsWith(id + ".sock"));
        const socket = Object.assign(new EventEmitter(), {
          setTimeout() {},
          destroy() {},
          write() {
            const browserProcess = index === 2 ? undefined : { pid: 101 + index, launchedAt: 1000 };
            const data = [{ id: 1, title: "Inbox", tabs: [{ id: 2, title: "Inbox", url: "" }] }];
            queueMicrotask(() => socket.emit("data", Buffer.from(JSON.stringify({ browserProcess, data }) + "\n")));
          },
        });
        queueMicrotask(() => socket.emit("connect"));
        return socket;
      },
    },
    "../windows": {
      getRunningApplications: async () => [
        { pid: 101, bundlePath: appPath, localizedName: "Firefox" },
        { pid: 102, bundlePath: "/B/Firefox.app", localizedName: "Firefox" },
      ],
    },
    "../helpers/browser-helper": {
      runBrowserHelper: async () =>
        JSON.stringify([
          {
            id: "21",
            title: "Inbox",
            tabs: [{ id: "21:ax:1", title: "Inbox", url: "" }],
            browserProcess: { pid: 101, launchedAt: 1000 },
          },
        ]),
    },
  });
  const config = { id: "firefox", engine: "firefox", appName: "Firefox", appPath };
  const { getBrowserWindows } = load("src/browsers/client.ts");
  for (const seed of [[native], []]) {
    const rows = await getBrowserWindows(config, seed);
    assert.deepEqual(
      rows.map((row: { id: string }) => row.id),
      [sessions[0] + ":1"],
    );
  }
});
