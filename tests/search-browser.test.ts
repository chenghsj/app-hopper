import assert from "node:assert/strict";
import test from "node:test";
import { assetPath, readAsset, readFixture, runSwiftHarness, swiftFunction } from "./swift-harness.ts";
import createLoader from "./load-ts.ts";
import { findAll, renderer } from "./render-ui.ts";
import type { TestNode } from "./render-ui.ts";

test("Search combines current and parked Spaces using the window that owns each saved row", () => {
  assert.equal(runSwiftHarness(readFixture("search-spaces.swift"), [assetPath("search-spaces.swift")]).trim(), "ok");
});

test("Search reads only scripted window IDs and ignores closed, foreign and unrelated descriptions", () => {
  const source = readAsset("search-browser.swift");
  assert.doesNotMatch(source, /CGWindowListCopyWindowInfo\(/);
  const lookup = swiftFunction(source.replace(/^ {2}private static func /gm, "func "), "windowDescriptions").replace(
    "CGWindowListCreateDescriptionFromArray(",
    "fixtureDescriptions(",
  );
  runSwiftHarness(`
    import CoreGraphics
    import Foundation
    var calls = 0
    func fixtureDescriptions(_ ids: CFArray) -> Any? {
      calls += 1
      let requested = (0..<CFArrayGetCount(ids)).map { UInt(bitPattern: CFArrayGetValueAtIndex(ids, $0)) }
      precondition(requested.sorted() == [10, 11, 12, 13])
      return [(13, 42), (11, 77), (10, 42), (99, 42)].map { id, pid in
        [kCGWindowNumber as String: NSNumber(value: id), kCGWindowOwnerPID as String: NSNumber(value: pid)]
      }
    }
    ${lookup}
    precondition(windowDescriptions([0, -1], pid: 42).isEmpty && calls == 0)
    let rows = windowDescriptions([10, 11, 12, 13, 10], pid: 42)
    precondition(rows.keys.sorted() == [10, 13] && calls == 1)
  `);
});

test("Search switches tabs without opening its sidebar, tab bar or search field or typing a URL", () => {
  const source = readAsset("search-browser.swift");
  assert.equal(source.includes("Show Sidebar"), false);
  assert.equal(source.includes("Show Tab Bar"), false);
  assert.equal(source.includes("Search Tabs…"), false);
  assert.equal(source.includes("AXUIElementSetAttributeValue"), false);
});

test("Search distinguishes square pins, shortened rows, tab groups and aliases and rejects ambiguous targets", () => {
  const sources = [
    "search-browser.swift",
    "search-spaces.swift",
    "native-window-input.swift",
    "browser-accessibility.swift",
    "window-spaces.swift",
    "window-focus.swift",
  ].map(assetPath);
  assert.equal(runSwiftHarness(readFixture("search-picker.swift"), sources).trim(), "ok");
});

test("Search Space names participate in root and browser search and focus carries the exact window and tab", async () => {
  const calls: string[][] = [];
  const load = createLoader({
    "../helpers/browser-helper": {
      runBrowserHelper: async (name, args) => {
        assert.equal(name, "search-browser");
        calls.push(args);
        if (args[0] === "focus") return "ok";
        return JSON.stringify([
          {
            id: "27",
            title: "Personal page",
            tabs: [
              {
                id: "00000000-0000-4000-8000-000000000001",
                workspace: "Personal",
                title: "Inbox",
                url: "https://example.org/inbox",
              },
              {
                id: "00000000-0000-4000-8000-000000000002",
                workspace: "Work",
                title: "Inbox",
                url: "https://example.org/inbox",
              },
            ],
          },
        ]);
      },
    },
  });
  const browser = load("src/browsers/registry.ts").getBrowserByAppName("Search", "/Applications/Search.app");
  const client = load("src/browsers/client.ts");
  const search = load("src/search-results.ts");
  const app = { id: "Search", name: "Search", pids: [1], windows: [] };
  const windows = await client.getBrowserWindows(browser, []);
  for (const query of ["Work", "Search Work Inbox", "work example.org"]) {
    const hits = search.searchApplications([app], query, { search: windows }, {});
    assert.deepEqual(
      hits.map((hit: { tab: { workspace: string } }) => hit.tab.workspace),
      ["Work"],
    );
    assert.deepEqual(
      search
        .searchBrowserWindows(windows, "Search", query)
        .map((hit: { tab: { workspace: string } }) => hit.tab.workspace),
      ["Work"],
    );
  }
  await client.focusBrowserTab(browser, windows[0], windows[0].tabs[1]);
  assert.deepEqual(calls.at(-1), ["focus", "Search", "27", "00000000-0000-4000-8000-000000000002", "Inbox"]);
});

const browser = { id: "search", appName: "Search", engine: "search" };
const personal = { id: "1", title: "Mail", url: "https://example.org/inbox", workspace: "Personal" };
const work = { id: "2", title: "Inbox", url: "https://work.example", workspace: "Work" };
const shortcut = { ...personal, id: "3", title: "Inbox shortcuts" };

test("Search can focus each native window when Automation is denied, including a single window", async () => {
  const native = [10, 11].map((id) => ({
    id,
    app: "Search",
    pid: 42,
    title: `Window ${id}`,
    space: 1,
    frame: { x: id * 10, y: 0, w: 800, h: 600 },
  }));
  const load = createLoader({
    "../helpers/browser-helper": {
      runBrowserHelper: async () =>
        JSON.stringify(
          native.map((win) => ({
            id: String(win.id),
            title: win.title,
            tabs: [],
            windowOnlyPID: win.pid,
          })),
        ),
    },
  });
  const windows = await load("src/browsers/native.ts").getNativeBrowserWindows(browser, native);
  const calls: unknown[][] = [];
  const mocks = { "./windows": { focusNativeWindowById: async (...args: unknown[]) => calls.push(args) } };
  for (const available of [windows, windows.slice(1)]) {
    const view = renderer({ browserWindows: available }, mocks, "src/browser-windows.tsx", "BrowserWindowsView", {
      browser,
    });
    const rows = findAll(view.render(), (node) => node.type === view.ui.List.Item);
    assert.equal(rows.length, available.length);
    const last = rows.at(-1)!;
    assert.match(last.props.subtitle, /Allow Automation/);
    await findAll(last, (node) => node.props.title === "Focus Window")[0].props.onAction();
    assert.deepEqual(calls.at(-1), [11, 42, browser]);
  }
});

test("a Search window without public tabs offers focus and no Automation prompt", async () => {
  const browserWindow = { id: "11", title: "Search", tabs: [], windowOnlyPID: 42, noPublicTabs: true };
  const load = createLoader({
    "../helpers/browser-helper": { runBrowserHelper: async () => JSON.stringify([browserWindow]) },
  });
  const windows = await load("src/browsers/native.ts").getNativeBrowserWindows(browser, []);
  const calls: unknown[][] = [];
  const mocks = { "./windows": { focusNativeWindowById: async (...args: unknown[]) => calls.push(args) } };
  const view = renderer({ browserWindows: windows }, mocks, "src/browser-windows.tsx", "BrowserWindowsView", {
    browser,
  });
  const [row] = findAll(view.render(), (node) => node.type === view.ui.List.Item);
  assert.equal(row.props.subtitle, "No public tabs available");
  await findAll(row, (node) => node.props.title === "Focus Window")[0].props.onAction();
  assert.deepEqual(calls, [[11, 42, browser]]);
  assert.equal(load("src/browser-empty-state.ts").tabsEmptyState(browser, windows[0], "").title, "No Public Tabs");
});

for (const viewName of ["BrowserWindowsView", "BrowserTabsView"]) {
  test(`${viewName} retains the latest live Search handles across refresh and failure`, () => {
    const initial = { id: "27", title: "Window", tabs: [personal] };
    const fresh = { ...initial, tabs: [work] };
    const { createBrowserSnapshot } = createLoader({})("src/browsers/snapshot.ts");
    const root = viewName === "BrowserWindowsView";
    const live = root ? [fresh] : fresh;
    let state: "loading" | "ready" | "error" = "loading";
    const view = renderer(
      {},
      {
        "@raycast/utils": {
          useCachedPromise: (_fn, _args, options) => {
            if (state === "ready") options.onData(live);
            return {
              isLoading: state === "loading",
              error: state === "error" ? new Error("Read failed") : undefined,
              data: live,
            };
          },
        },
      },
      "src/browser-windows.tsx",
      viewName,
      { browser, window: initial, initialSnapshot: createBrowserSnapshot(browser, { windows: [initial] }) },
    );
    const titles = () =>
      findAll(view.render(), (node) => node.type === view.ui.List.Item).map((node) => node.props.title);
    assert.deepEqual(titles(), [personal.title]);
    state = "ready";
    assert.deepEqual(titles(), [work.title]);
    state = "loading";
    assert.deepEqual(titles(), [work.title]);
    state = "error";
    assert.deepEqual(titles(), [work.title]);
  });
}

for (const config of [browser, { id: "zen", appName: "Zen", engine: "firefox" }]) {
  for (const viewName of ["BrowserWindowsView", "BrowserTabsView"]) {
    test(`${viewName} groups ${config.appName} tabs while browsing and restores the sections after clearing a ranked query`, () => {
      const window = { id: "27", title: "Mail", space: 3, tabs: [personal, work, shortcut] };
      const view = renderer({ browserWindows: [window] }, {}, "src/browser-windows.tsx", viewName, {
        browser: config,
        window,
      });
      const rows = (tree: TestNode) => findAll(tree, (node) => node.type === view.ui.List.Item);
      const sections = (tree: TestNode) => findAll(tree, (node) => node.type === view.ui.List.Section);
      const grouped = () =>
        sections(view.render()).map((section) => [
          section.props.title,
          section.props.subtitle,
          rows(section).map((row) => row.props.title),
        ]);
      const expected = [
        ["Personal", "2", ["Mail", "Inbox shortcuts"]],
        ["Work", "1", ["Inbox"]],
      ];
      assert.deepEqual(grouped(), expected);
      assert.deepEqual(rows(view.render())[0].props.accessories, [{ text: "Space 3" }]);

      view.render().props.onSearchTextChange("inbox");
      const results = view.render();
      assert.equal(sections(results).length, 0);
      assert.deepEqual(
        rows(results).map((row) => [row.props.title, row.props.accessories[0].text]),
        [
          ["Inbox", "Work"],
          ["Inbox shortcuts", "Personal"],
          ["Mail", "Personal"],
        ],
      );
      view.render().props.onSearchTextChange("  ");
      assert.deepEqual(grouped(), expected);
    });
  }
}

test("Search labels even a single Space and retains tabs without a Space name", () => {
  const unknown = { id: "4", title: "Untitled", url: "" };
  for (const [tabs, sectionTitles] of [
    [
      [personal, shortcut, unknown],
      ["Personal", "Other Tabs"],
    ],
    [
      [personal, work, unknown],
      ["Personal", "Work", "Other Tabs"],
    ],
  ] as const) {
    const window = { id: "27", title: "Mail", tabs };
    const view = renderer({ browserWindows: [window] }, {}, "src/browser-windows.tsx", "BrowserWindowsView", {
      browser,
    });
    const tree = view.render();
    const sections = findAll(tree, (node) => node.type === view.ui.List.Section);
    assert.deepEqual(
      sections.map((section) => section.props.title),
      sectionTitles,
    );
    assert.deepEqual(
      findAll(tree, (node) => node.type === view.ui.List.Item).map((row) => row.props.title),
      tabs.map((tab) => tab.title),
    );
  }
});

test("Search opens with Space sections across windows and each tab action keeps its owning window", async () => {
  const windows = [
    { id: "27", title: "Main", tabs: [personal, work] },
    { id: "28", title: "Second", tabs: [{ ...work, id: "other", title: "Second inbox" }] },
    { id: "29", title: "Empty", tabs: [] },
  ];
  const focused: unknown[][] = [];
  const view = renderer(
    { browserWindows: windows },
    {
      "./browsers/client": { focusBrowserTab: async (...args: unknown[]) => focused.push(args) },
    },
    "src/browser-windows.tsx",
    "BrowserWindowsView",
    { browser },
  );
  const tree = view.render();
  const sections = findAll(tree, (node) => node.type === view.ui.List.Section);
  assert.deepEqual(
    sections.map((s) => [s.props.title, s.props.subtitle]),
    [
      ["Personal", "1"],
      ["Work", "2"],
    ],
  );
  const rows = findAll(sections[1], (node) => node.type === view.ui.List.Item);
  await findAll(rows[1], (node) => node.props.title === "Switch to Tab")[0].props.onAction();
  assert.deepEqual(focused[0], [browser, windows[1], windows[1].tabs[0]]);
  assert.ok(findAll(tree, (node) => node.type === view.ui.List.Item && node.props.title === "Empty").length);
});

test("Search internal pages show the manual selection action in both tab lists", () => {
  const tabs = [
    { id: "a", title: "Settings", url: "" },
    { id: "b", title: "History", url: "search://history" },
    personal,
  ];
  const window = { id: "27", title: "Mail", tabs };
  for (const viewName of ["BrowserTabsView", "BrowserWindowsView"]) {
    const view = renderer({ browserWindows: [window] }, {}, "src/browser-windows.tsx", viewName, { browser, window });
    const rows = findAll(view.render(), (node) => node.type === view.ui.List.Item);
    assert.deepEqual(
      rows.map((row) => row.props.subtitle.value),
      ["Select manually in Search", "Select manually in Search", "example.org/inbox"],
    );
    assert.deepEqual(
      rows.map((row) => findAll(row, (node) => node.type === view.ui.Action)[0].props.title),
      ["Select Manually in Search", "Select Manually in Search", "Switch to Tab"],
    );
  }
});
