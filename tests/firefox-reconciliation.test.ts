import { summarizeBrowserWindows } from "../src/browsers/snapshot";
import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import type { BrowserTab, BrowserWindow, BrowserConfig } from "../src/browsers/types";
import createLoader from "./load-ts.ts";

const session = "abcdef1234567890";
const companionWindow = (id = 1) => ({
  id,
  title: "Current page",
  tabs: [{ id: id + 10, title: "Current page", url: "https://example.com" }],
});
const unavailableWindow = (id = "155", title = "Zen Browser"): BrowserWindow => ({
  id,
  title,
  space: 1,
  tabs: [],
  tabListUnavailable: true,
});

function adapter(bridgeWindows: ReturnType<typeof companionWindow>[], axWindows: BrowserWindow[]) {
  const load = createLoader({
    "node:fs/promises": { readdir: async () => [`${session}.sock`] },
    "node:net": {
      createConnection: () => {
        const socket = Object.assign(new EventEmitter(), {
          setTimeout() {},
          destroy() {},
          write() {
            queueMicrotask(() => socket.emit("data", Buffer.from(JSON.stringify({ data: bridgeWindows }) + "\n")));
          },
        });
        queueMicrotask(() => socket.emit("connect"));
        return socket;
      },
    },
    "../helpers/browser-helper": { runBrowserHelper: async () => JSON.stringify(axWindows) },
  });
  return load("src/browsers/firefox.ts");
}

function nativeWindows(appName: string, windows: BrowserWindow[]) {
  return windows.map((window) => ({
    id: Number(window.id),
    pid: 123,
    app: appName,
    title: window.title,
    space: window.space,
    frame: { x: 0, y: 0, w: 800, h: 600 },
    "has-ax-reference": true,
  }));
}

const { reconcileFirefoxWindows } = createLoader({})("src/browsers/firefox-reconciliation.ts");
const owner = { pid: 123, launchedAt: 1000 };
const emptyZen: BrowserWindow = { id: `${session}:3`, title: "", tabs: [], browserProcess: owner };
const emptyAX: BrowserWindow = { ...unavailableWindow("156"), browserProcess: owner };
const populatedZen: BrowserWindow = {
  id: `${session}:5`,
  browserProcess: owner,
  title: "ChatGPT",
  tabs: ["YouTube", "Settings", "ChatGPT"].map((title, i) => ({
    id: `${session}:${i + 10}`,
    title,
    url: "",
    workspace: i < 2 ? "Space" : "test",
  })),
};
const populatedAX = { ...unavailableWindow("155", "ChatGPT"), browserProcess: owner };

test("Zen pairs the remaining empty window after matching the populated window, independent of list order", () => {
  for (const native of [
    [populatedAX, emptyAX],
    [emptyAX, populatedAX],
  ]) {
    const windows: BrowserWindow[] = reconcileFirefoxWindows([emptyZen, populatedZen], native, 2, "zen");
    assert.deepEqual(
      windows.map((window) => [window.id, window.nativeWindowId, window.tabs.length, window.tabListUnavailable]),
      [
        [emptyZen.id, emptyAX.id, 0, false],
        [populatedZen.id, populatedAX.id, 3, false],
      ],
    );
    assert.deepEqual(windows[1].tabs, populatedZen.tabs);
  }
});

test("an empty Zen window cannot claim a conflicting, unowned or unaccounted-for native window", () => {
  const companions = [emptyZen, populatedZen];
  for (const extra of [
    { ...emptyAX, title: "Private page" },
    { ...emptyAX, activeTabUrl: "https://example.org" },
    { ...emptyAX, tabs: populatedZen.tabs, tabListUnavailable: false },
    { ...emptyAX, browserProcess: undefined },
    { ...emptyAX, browserProcess: { ...owner, launchedAt: 2000 } },
  ]) {
    assert.equal(reconcileFirefoxWindows(companions, [populatedAX, extra], 2, "zen").length, 3);
  }
  const native = [populatedAX, emptyAX];
  assert.equal(reconcileFirefoxWindows(companions, native, 3, "zen").length, 3);
  assert.equal(reconcileFirefoxWindows(companions, [...native, { ...emptyAX, id: "157" }], 3, "zen").length, 4);
  assert.equal(reconcileFirefoxWindows(companions, native, 2, "firefox").length, 3);
});

test("two indistinguishable empty Zen windows appear once each without guessing their macOS Spaces", () => {
  const companions = [emptyZen, { ...emptyZen, id: `${session}:6` }];
  const native = [{ ...emptyAX, id: "157", space: 3 }, emptyAX];
  const windows: BrowserWindow[] = reconcileFirefoxWindows(companions, native, 2, "zen");
  assert.deepEqual(windows, companions);
});

for (const [appName, title] of [
  ["Firefox", "Mozilla Firefox"],
  ["Zen", "Zen Browser"],
]) {
  const browser: BrowserConfig = { id: appName.toLowerCase(), appName, engine: "firefox" };
  test(`${appName} shows one companion window when AX only exposes the browser name`, async () => {
    const axWindows = [unavailableWindow("155", title)];
    const firefox = adapter([companionWindow()], axWindows);
    const native = nativeWindows(appName, axWindows);
    const windows = await firefox.getFirefoxWindows(browser, native);
    assert.equal(windows.length, 1, "must not append a duplicate Tab list unavailable row");
    assert.equal(windows[0].tabListUnavailable, false);
    assert.equal(windows[0].id, `${session}:1`, "focus must keep using the companion session");
    assert.equal(windows[0].nativeWindowId, "155");
    assert.equal(windows[0].tabs[0].id, `${session}:11`);
    assert.equal(windows[0].space, 1);
    assert.deepEqual(summarizeBrowserWindows(windows), { windows: 1, tabs: 1 });
  });
}

test("multiple unavailable native windows stay visible when companion coverage is unknown", async () => {
  const axWindows = [unavailableWindow(), unavailableWindow("156")];
  const windows = await adapter([companionWindow()], axWindows).getFirefoxWindows(
    { appName: "Zen" },
    nativeWindows("Zen", axWindows),
  );
  assert.equal(windows.length, 3);
  assert.equal(windows.filter((window: BrowserWindow) => window.tabListUnavailable).length, 2);
});

test("multiple companion windows are not assigned one native window by position", async () => {
  const axWindows = [unavailableWindow()];
  const windows = await adapter([companionWindow(), companionWindow(2)], axWindows).getFirefoxWindows(
    { appName: "Zen" },
    nativeWindows("Zen", axWindows),
  );
  assert.equal(windows.length, 3);
});

test("a readable AX window with different tabs is not merged by window count", async () => {
  const axWindows = [
    { ...unavailableWindow(), tabListUnavailable: false, tabs: [{ id: "native-tab", title: "Other page", url: "" }] },
  ];
  const windows = await adapter([companionWindow()], axWindows).getFirefoxWindows(
    { appName: "Zen" },
    nativeWindows("Zen", axWindows),
  );
  assert.equal(windows.length, 2);
});

test("unique title matches still reconcile individual windows in a multi-window browser", async () => {
  const axWindows = [unavailableWindow("155", "Current page"), unavailableWindow("156", "Private page")];
  const windows = await adapter([companionWindow()], axWindows).getFirefoxWindows(
    { appName: "Zen" },
    nativeWindows("Zen", axWindows),
  );
  assert.equal(windows.length, 2);
  assert.equal(windows[0].id, `${session}:1`);
  assert.equal(windows[0].nativeWindowId, "155");
  assert.equal(windows[0].space, 1);
  assert.equal(windows[1].id, "156");
  assert.equal(windows[1].tabListUnavailable, true);
});

for (const appName of ["Firefox", "Zen"]) {
  test(`${appName} reconciles same-title windows by available URLs without duplicate search rows`, async () => {
    const bridge = [companionWindow(1), companionWindow(2)].map((window, index) => ({
      ...window,
      tabs: [{ ...window.tabs[0], url: `https://www.example.org/#window-${index}` }],
    }));
    // Reverse native order: positional matching would assign the wrong Space and native identity.
    const axWindows = [1, 0].map((index) => ({
      id: String(155 + index),
      title: "Current page",
      space: index + 1,
      tabs: [{ id: `native-${index}`, title: "Current page", url: `example.org/#window-${index}` }],
    }));
    const firefox = adapter(bridge, axWindows);
    const native = nativeWindows(appName, axWindows);
    const windows = await firefox.getFirefoxWindows({ appName }, native);
    assert.equal(windows.length, 2, "AX fallbacks must not duplicate the two companion windows");
    assert.deepEqual(
      windows.map((window: BrowserWindow) => [window.id, window.nativeWindowId, window.space, window.tabs[0].id]),
      [
        [`${session}:1`, "155", 1, `${session}:11`],
        [`${session}:2`, "156", 2, `${session}:12`],
      ],
    );
    assert.deepEqual(summarizeBrowserWindows(windows), { windows: 2, tabs: undefined });
  });
}

test("ambiguous same-title windows with no URL evidence remain separate", async () => {
  const axWindows = [155, 156].map((id) => ({
    id: String(id),
    title: "Current page",
    space: id - 154,
    tabs: [{ id: `native-${id}`, title: "Current page", url: "" }],
  }));
  const windows = await adapter([companionWindow(1), companionWindow(2)], axWindows).getFirefoxWindows(
    { appName: "Firefox" },
    nativeWindows("Firefox", axWindows),
  );
  assert.equal(windows.length, 4);
  assert(windows.slice(0, 2).every((window: BrowserWindow) => window.nativeWindowId === undefined));
});

for (const appName of ["Firefox", "Zen"]) {
  test(`${appName} pairs unreadable same-title windows using their retained address-bar URLs`, async () => {
    const bridge = [companionWindow(1), companionWindow(2)].map((window, index) => ({
      ...window,
      tabs: [{ ...window.tabs[0], url: `https://www.example.org/#window-${index}` }],
    }));
    const axWindows = [1, 0].map((index) => ({
      ...unavailableWindow(String(155 + index), "Current page"),
      space: index + 1,
      activeTabUrl: `example.org/#window-${index}`,
    }));
    const firefox = adapter(bridge, axWindows);
    const windows = await firefox.getFirefoxWindows({ appName }, nativeWindows(appName, axWindows));
    assert.equal(windows.length, 2, "Pair actual windows instead of collapsing duplicate observations");
    assert.deepEqual(
      windows.map((window: BrowserWindow) => [window.id, window.nativeWindowId, window.space]),
      [
        [`${session}:1`, "155", 1],
        [`${session}:2`, "156", 2],
      ],
    );
  });
}

test("a unique URL match resolves before title-only candidates so the other window can also pair", async () => {
  const bridge = [companionWindow(1), companionWindow(2)].map((window, index) => ({
    ...window,
    title: "YouTube",
    tabs: [{ ...window.tabs[0], title: "YouTube", url: index === 0 ? "about:blank" : "https://www.youtube.com/" }],
  }));
  const axWindows = [
    { ...unavailableWindow("155", "YouTube"), space: 1 },
    { ...unavailableWindow("156", "YouTube"), space: 2, activeTabUrl: "youtube.com" },
  ];
  const windows = await adapter(bridge, axWindows).getFirefoxWindows(
    { appName: "Zen" },
    nativeWindows("Zen", axWindows),
  );
  assert.deepEqual(
    windows.map((window: BrowserWindow) => [window.id, window.nativeWindowId, window.space]),
    [
      [`${session}:1`, "155", 1],
      [`${session}:2`, "156", 2],
    ],
  );
});

test("trimmed www addresses remain ambiguous when two companion hosts have the same visible address", async () => {
  const bridge = [companionWindow(1), companionWindow(2)].map((window, index) => ({
    ...window,
    tabs: [{ ...window.tabs[0], url: index === 0 ? "https://www.example.com/" : "https://example.com/" }],
  }));
  const axWindows = [{ ...unavailableWindow("155", "Current page"), activeTabUrl: "example.com" }];
  const windows = await adapter(bridge, axWindows).getFirefoxWindows(
    { appName: "Zen" },
    nativeWindows("Zen", axWindows),
  );
  assert.equal(windows.length, 3);
  assert(windows.slice(0, 2).every((window: BrowserWindow) => window.nativeWindowId === undefined));
});

test("an explicit native URL preserves host differences instead of stripping www", async () => {
  const bridge = [{ ...companionWindow(), tabs: [{ id: 11, title: "Current page", url: "https://www.example.com/" }] }];
  const axWindows = [{ ...unavailableWindow("155", "Current page"), activeTabUrl: "https://example.com/" }];
  const windows = await adapter(bridge, axWindows).getFirefoxWindows(
    { appName: "Zen" },
    nativeWindows("Zen", axWindows),
  );
  assert.equal(windows.length, 2);
  assert.equal(windows[0].nativeWindowId, undefined);
});

test("conflicting known URLs do not merge even when the title is unique", async () => {
  for (const url of ["http://example.com/", "https://example.com/#other", "https://example.com/?other=1"]) {
    const axWindows = [
      {
        id: "155",
        title: "Current page",
        tabs: [{ id: "native-tab", title: "Current page", url }],
      },
    ];
    const windows = await adapter([companionWindow()], axWindows).getFirefoxWindows(
      { appName: "Firefox" },
      nativeWindows("Firefox", axWindows),
    );
    assert.equal(windows.length, 2, `must retain the native window for ${url}`);
  }
});

test("schemeless addresses with absolute URLs in queries and fragments reconcile without duplicates", async () => {
  for (const appName of ["Firefox", "Zen"]) {
    for (const address of [
      "example.com/?next=https://other.com/",
      "example.com/#https://other.com/",
      "example.com:8443/?next=https://other.com/",
    ]) {
      const bridge = [{ ...companionWindow(), tabs: [{ id: 11, title: "Current page", url: `https://${address}` }] }];
      const axWindows = [
        {
          id: "155",
          title: "Current page",
          space: 3,
          tabs: [{ id: "native-tab", title: "Current page", url: address }],
        },
      ];
      const firefox = adapter(bridge, axWindows);
      const browser = { appName };
      const native = nativeWindows(appName, axWindows);
      const windows = await firefox.getFirefoxWindows(browser, native);
      assert.equal(windows.length, 1, `${appName}: ${address} must not duplicate the window`);
      assert.equal(windows[0].nativeWindowId, "155");
      assert.equal(windows[0].space, 3);
      assert.deepEqual(summarizeBrowserWindows(windows), { windows: 1, tabs: 1 });
    }
  }
});

test("Zen keeps the active companion URL when the verified sidebar shows only its hostname", async () => {
  const { observeFirefoxWindows } = createLoader({})("src/browsers/firefox-observation.ts");
  const active = { id: `${session}:11`, title: "Project", url: "https://mail.example/inbox" };
  const window = {
    id: `${session}:1`,
    title: active.title,
    activeTabUrl: active.url,
    tabs: [active],
    isLastFocused: true,
    focusRevision: 4,
    browserProcess: owner,
  };
  async function tabsFor(url: string, focusRevision = 4, nativeFocused = true) {
    const row = { id: "zen-space:ax-1", title: active.title, url, workspace: "test" };
    const ax = { ...window, id: "155", isLastFocused: nativeFocused };
    const windows: BrowserWindow[] = await observeFirefoxWindows({
      browserId: "zen",
      profiles: Promise.resolve([window]),
      nativeWindows: nativeWindows("Zen", [ax]),
      scopeProfiles: async () => [window],
      readAX: async () => ({ windows: [ax], spaceTabs: new Map([[ax.id, [row]]]) }),
      readStatus: async () => ({ lastFocusedWindowId: 1, focusRevision, browserProcess: owner }),
    });
    return windows[0].tabs;
  }
  assert.deepEqual(await tabsFor("mail.example"), [{ ...active, workspace: "test" }]);
  assert.equal((await tabsFor("mail.example", 5)).length, 2);
  assert.equal((await tabsFor("mail.example", 4, false)).length, 2, "content alone cannot verify the focused AX row");
  for (const url of ["other.example", "mail.example/archive", "https://mail.example/"]) {
    assert.equal((await tabsFor(url)).length, 2);
  }
});

test("Zen preserves companion IDs and duplicate titles when only the sidebar reports Spaces", async () => {
  const bridge = [
    {
      ...companionWindow(),
      tabs: [
        { id: 11, title: "Inbox", url: "https://example.com/work" },
        { id: 12, title: "Inbox", url: "https://example.com/home" },
        { id: 13, title: "Project", url: "https://example.com/project" },
      ],
    },
  ];
  const sidebar = [
    { id: "ax-1", title: "Inbox", url: "", workspace: "Personal" },
    { id: "ax-3", title: "Project", url: "", workspace: "Work" },
    { id: "ax-4", title: "Local", url: "", workspace: "Work" },
  ];
  const ax = [{ ...unavailableWindow("155", "Current page"), workspaceTabs: sidebar }];
  const loadTabs = async () =>
    (await adapter(bridge, ax).getFirefoxWindows({ appName: "Zen" }, nativeWindows("Zen", ax)))[0].tabs;
  const expected = bridge[0].tabs.map((tab) => ({ ...tab, id: `${session}:${tab.id}` }));
  assert.deepEqual(await loadTabs(), [
    ...expected.slice(0, 2),
    { ...expected[2], workspace: "Work" },
    { ...sidebar[2], id: "zen-space:ax-4" },
  ]);
  sidebar.push({ id: "ax-2", title: "Inbox", url: "example.com/work", workspace: "Work" });
  assert.deepEqual(await loadTabs(), [
    { ...expected[0], workspace: "Work" },
    { ...expected[1], workspace: "Personal" },
    { ...expected[2], workspace: "Work" },
    { ...sidebar[2], id: "zen-space:ax-4" },
  ]);
});

test("two same-title Zen sidebar tabs count twice and the ambiguous companion ID stays searchable by URL", async () => {
  const bridge = [{ ...companionWindow(), tabs: [{ id: 11, title: "Inbox", url: "https://mail.example/one" }] }];
  const sidebar = ["Work", "Personal"].map((workspace, i) => ({ id: `ax-${i}`, title: "Inbox", workspace, url: "" }));
  const ax = [{ ...unavailableWindow("155", "Current page"), workspaceTabs: sidebar }];
  const zen = { id: "zen", appName: "Zen", engine: "firefox" };
  const native = nativeWindows("Zen", ax);
  const adapterUnderTest = adapter(bridge, ax);
  const [window] = await adapterUnderTest.getFirefoxWindows(zen, native);
  assert.deepEqual(
    window.tabs.map((tab: { workspace: string }) => tab.workspace),
    ["Work", "Personal"],
  );
  assert.equal(summarizeBrowserWindows([window]).tabs, 2);
  const app = { id: "Zen", name: "Zen", windows: [], pids: [] };
  const { searchApplications, searchBrowserWindows } = createLoader({})("src/search-results.ts");
  assert.equal(searchBrowserWindows([window], "Zen", "Inbox").length, 2);
  assert.equal(searchApplications([app], "Inbox", { zen: [window] }, {}).length, 2);
  const [match] = searchApplications([app], "mail.example", { zen: [window] }, {});
  assert.equal(match.tab.id, `${session}:11`);
  const load = createLoader({});
  const data = { browserTabs: { zen: [window] }, axWindowsByPid: {}, browserCounts: {} };
  const evidence = load("src/app-window-evidence.ts").buildAppWindowEvidenceMap([app], data);
  const retained = load("src/application-selection.ts").applicationResults(
    { cached: [], target: match },
    { apps: [app], data, evidence },
    { matches: [] },
  );
  assert.equal(retained.target.tab.id, match.tab.id);
  bridge[0].tabs.push({ id: 12, title: "Inbox", url: "https://personal.example/inbox" });
  const [both] = await adapter(bridge, ax).getFirefoxWindows(zen, native);
  assert.deepEqual(
    both.tabs.map((tab: BrowserTab) => tab.workspace),
    ["Work", "Personal"],
  );
  assert.equal(searchBrowserWindows([both], "Zen", "Work Inbox")[0].tab.id, "zen-space:ax-0");
  assert.equal(searchApplications([app], "personal.example", { zen: [both] }, {})[0].tab.id, `${session}:12`);
});

test("multiple native windows cannot claim the same companion URL", async () => {
  const axWindows = [155, 156].map((id) => ({
    id: String(id),
    title: "Current page",
    tabs: [{ id: `native-${id}`, title: "Current page", url: "https://example.com/" }],
  }));
  const windows = await adapter([companionWindow()], axWindows).getFirefoxWindows(
    { appName: "Firefox" },
    nativeWindows("Firefox", axWindows),
  );
  assert.equal(windows.length, 3, "URL evidence must also be unique on the native side");
});

test("partial URL evidence matches duplicate tab titles without reusing a companion tab", async () => {
  const bridge = [
    {
      ...companionWindow(),
      tabs: [
        { id: 11, title: "Current page", url: "https://example.com/#a" },
        { id: 12, title: "Current page", url: "https://example.com/#b" },
      ],
    },
  ];
  const axWindows = [
    {
      id: "155",
      title: "Current page",
      space: 3,
      tabs: [
        { id: "native-a", title: "Current page", url: "example.com/#a" },
        { id: "native-b", title: "Current page", url: "" },
      ],
    },
  ];
  const windows = await adapter(bridge, axWindows).getFirefoxWindows(
    { appName: "Firefox" },
    nativeWindows("Firefox", axWindows),
  );
  assert.equal(windows.length, 1);
  assert.equal(windows[0].nativeWindowId, "155");
  assert.equal(windows[0].space, 3);
  axWindows[0].tabs[1].url = "example.com/#a";
  const conflict = await adapter(bridge, axWindows).getFirefoxWindows(
    { appName: "Firefox" },
    nativeWindows("Firefox", axWindows),
  );
  assert.equal(conflict.length, 2, "two native tabs cannot reuse the same companion tab as URL evidence");
});

for (const appName of ["Firefox", "Zen"]) {
  for (const reportsActiveUrl of [false, true]) {
    test(`${appName} does not assign a background tab's private native window (${reportsActiveUrl ? "new" : "legacy"} companion)`, async () => {
      const bridge = [
        {
          ...companionWindow(),
          ...(reportsActiveUrl ? { activeTabUrl: "https://example.com/#active" } : {}),
          tabs: [
            { id: 11, title: "Current page", url: "https://example.com/#active" },
            { id: 12, title: "Current page", url: "https://example.com/#background" },
          ],
        },
      ];
      const axWindows = [
        { ...unavailableWindow("155", "Current page"), space: 1 },
        {
          ...unavailableWindow("156", "Current page"),
          space: 2,
          activeTabUrl: "https://example.com/#background",
        },
      ];
      const windows = await adapter(bridge, axWindows).getFirefoxWindows(
        { appName },
        nativeWindows(appName, axWindows),
      );
      assert.equal(windows[0].nativeWindowId, reportsActiveUrl ? "155" : undefined);
      assert.equal(windows[0].space, reportsActiveUrl ? 1 : undefined);
      assert(
        windows.some((window: BrowserWindow) => window.id === "156"),
        "Keep the uncovered private window",
      );
      if (!reportsActiveUrl) {
        assert.equal(windows.length, 3, "Duplicate titles without active-tab identity must stay unresolved");
      }
    });
  }

  test(`${appName} pairs duplicate tab titles using the companion's actual active URL`, async () => {
    const bridge = [
      {
        ...companionWindow(),
        activeTabUrl: "https://example.com/#active",
        tabs: [
          { id: 11, title: "Current page", url: "https://example.com/#background" },
          { id: 12, title: "Current page", url: "https://example.com/#active" },
        ],
      },
    ];
    const axWindows = [
      { ...unavailableWindow("156", "Current page"), space: 2, activeTabUrl: "example.com/#background" },
      { ...unavailableWindow("155", "Current page"), space: 1, activeTabUrl: "example.com/#active" },
    ];
    const windows = await adapter(bridge, axWindows).getFirefoxWindows({ appName }, nativeWindows(appName, axWindows));
    assert.equal(windows[0].nativeWindowId, "155");
    assert.equal(windows[0].space, 1);
    assert(windows.some((window: BrowserWindow) => window.id === "156"));
  });
}
