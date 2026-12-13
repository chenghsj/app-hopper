import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import type { BrowserWindow } from "../src/browsers/types";
import createLoader from "./load-ts.ts";

const session = "abcdef1234567890";
const browserProcess = { pid: 123, launchedAt: 1000 };
const browser = { id: "zen", appName: "Zen", engine: "firefox" };

async function loadWindows(
  options: {
    firefoxAddress?: string;
    retryFails?: boolean;
    events?: string[];
    changedFocus?: boolean;
    changedProcess?: boolean;
    foreignNative?: boolean;
    switchAfterAX?: boolean;
    onlyFirstNative?: boolean;
    malformedAX?: boolean;
    zenSidebar?: "visible" | "hidden";
  } = {},
): Promise<BrowserWindow[]> {
  const firefox = Boolean(options.firefoxAddress);
  const config = firefox ? { ...browser, id: "firefox", appName: "Firefox" } : browser;
  let focused = options.switchAfterAX || options.zenSidebar || firefox ? 1 : 2;
  const title = (id: number) => (options.switchAfterAX || options.malformedAX ? `Page ${id}` : "YouTube");
  const bridge = options.zenSidebar
    ? [
        {
          id: 1,
          title: "Blank",
          activeTabUrl: "about:blank",
          tabs: [
            { id: 11, title: "Mail", url: "https://mail.example/" },
            { id: 12, title: "Blank", url: "about:blank" },
            { id: 13, title: "Notes", url: "file:///notes" },
          ],
        },
      ]
    : (firefox ? [1] : [1, 2]).map((id) => ({
        id,
        title: title(id),
        tabs: [{ id: id + 10, title: title(id), url: "https://www.youtube.com/" }],
      }));
  // Reverse native order and use identical frames so position cannot distinguish the windows.
  const native = (options.onlyFirstNative || options.zenSidebar || firefox ? [1] : [2, 1]).map((id) => ({
    id: String(154 + id),
    title: title(id),
    tabs: [],
    tabListUnavailable: true,
    activeTabUrl: options.switchAfterAX ? undefined : (options.firefoxAddress ?? "youtube.com"),
    space: id,
    isLastFocused: id === focused,
    browserProcess: options.foreignNative ? { ...browserProcess, launchedAt: 2000 } : browserProcess,
  }));
  let axReads = 0;
  const { getFirefoxWindows } = createLoader({
    "node:fs/promises": { readdir: async () => [`${session}.sock`] },
    "node:net": {
      createConnection: () => {
        const socket = Object.assign(new EventEmitter(), {
          setTimeout() {},
          destroy() {},
          write(message: string) {
            const command = JSON.parse(message).command;
            options.events?.push(command);
            const data =
              command === "status"
                ? {
                    version: "1.0.2",
                    lastFocusedWindowId: focused,
                    focusRevision: options.changedFocus ? 5 : 4,
                  }
                : bridge.map((window) => ({ ...window, isLastFocused: window.id === focused, focusRevision: 4 }));
            const owner =
              command === "status" && options.changedProcess ? { ...browserProcess, launchedAt: 2000 } : browserProcess;
            queueMicrotask(() =>
              socket.emit("data", Buffer.from(JSON.stringify({ data, browserProcess: owner }) + "\n")),
            );
          },
        });
        queueMicrotask(() => socket.emit("connect"));
        return socket;
      },
    },
    "../helpers/browser-helper": {
      runBrowserHelper: async () => {
        if (options.zenSidebar) {
          const address = "file:///pending";
          const win = { ...native[0], title: "Blank", activeTabUrl: address };
          if (options.zenSidebar === "hidden") return JSON.stringify([win]);
          const tabs = ["Mail", "Blank", "Notes", "Project"].map((title, i) => ({
            id: "155:ax:" + i,
            title,
            url: i === 1 ? address : "",
          }));
          return JSON.stringify([
            {
              ...win,
              tabs,
              tabListUnavailable: false,
              workspaceTabs: tabs.map((tab, i) => ({ ...tab, workspace: i === 3 ? "test" : "Space" })),
            },
          ]);
        }
        options.events?.push("ax");
        if (++axReads > 1 && options.retryFails) throw new Error("AX unavailable");
        if (!firefox) focused = 2;
        if (options.malformedAX) {
          const partial = { id: "stale", title: "Page 2", url: "", workspace: "Stale" };
          return JSON.stringify([{ ...native[0], workspaceTabs: [partial] }, { id: "invalid" }]);
        }
        return JSON.stringify(native);
      },
    },
  })("src/browsers/firefox.ts");
  return getFirefoxWindows(
    config,
    native.map((window) => ({
      ...window,
      id: Number(window.id),
      pid: 123,
      app: config.appName,
      frame: { x: 0, y: 30, w: 1920, h: 1050 },
    })),
  );
}

test("Firefox rechecks a single conflicting address with AX bracketed by companion list and status", async () => {
  const events: string[] = [];
  const firefoxAddress = "https://pending.example/";
  const windows = await loadWindows({ firefoxAddress, events });
  assert.equal(windows.length, 1);
  assert.equal(windows[0].nativeWindowId, "155");
  assert.equal("focusVerified" in windows[0], false);
  assert.deepEqual(events.slice(-3), ["list", "ax", "status"]);
  const changed = await loadWindows({ firefoxAddress, changedFocus: true });
  assert.equal(changed.length, 2);
  assert.equal(changed[0].nativeWindowId, undefined);
  const failed = await loadWindows({ firefoxAddress, retryFails: true });
  assert.equal(failed.length, 2);
  assert.equal(failed[1].activeTabUrl, firefoxAddress, "a failed recheck must preserve the original evidence");
  const fast: string[] = [];
  await loadWindows({ firefoxAddress: "youtube.com", events: fast });
  assert.deepEqual(fast.sort(), ["ax", "list"]);
});

test("a focus change after AX cannot give the second companion window the first native ID", async () => {
  const windows = await loadWindows({ switchAfterAX: true });
  assert.deepEqual(
    windows.map((window) => window.nativeWindowId),
    ["155", "156"],
  );
});

test("a single native window never verifies a late companion focus observation", async () => {
  const windows = await loadWindows({ switchAfterAX: true, onlyFirstNative: true });
  assert.deepEqual(
    windows.map((window) => window.nativeWindowId),
    ["155", undefined],
  );
});

test("Zen merges a current-Space companion with all sidebar Spaces despite an uncommitted address", async () => {
  const windows = await loadWindows({ zenSidebar: "visible" });
  assert.equal(windows.length, 1);
  assert.equal(windows[0].nativeWindowId, "155");
  assert.deepEqual(
    windows[0].tabs.map(({ id, workspace, url }) => [id, workspace, url]),
    [
      [`${session}:11`, "Space", "https://mail.example/"],
      [`${session}:12`, "Space", "about:blank"],
      [`${session}:13`, "Space", "file:///notes"],
      ["zen-space:155:ax:3", "test", ""],
    ],
  );
  const unstable = await loadWindows({ zenSidebar: "visible", changedFocus: true });
  assert.equal(unstable.length, 2);
  assert.equal(unstable[0].nativeWindowId, undefined);
});

test("Zen with a hidden sidebar shows one verified companion window even while editing the address", async () => {
  const windows = await loadWindows({ zenSidebar: "hidden" });
  assert.equal(windows.length, 1);
  assert.equal(windows[0].nativeWindowId, "155");
  assert.equal(windows[0].tabs.length, 3);
  assert(windows[0].tabs.every((tab) => !tab.workspace));
});

test("malformed AX output preserves companion tabs and discards partially decoded Zen Spaces", async () => {
  const windows = await loadWindows({ malformedAX: true });
  assert.deepEqual(
    windows.map((window) => window.nativeWindowId),
    ["155", "156"],
  );
  assert.deepEqual(
    windows.map((window) => window.tabs[0].id),
    [`${session}:11`, `${session}:12`],
  );
  assert(windows.every((window) => !window.tabs[0].workspace));
});

test("aborting companion discovery is handled while native discovery is still pending", async () => {
  let finishNative!: (windows: []) => void;
  const pending = new Promise<[]>((resolve) => {
    finishNative = resolve;
  });
  const { getFirefoxWindows } = createLoader({
    "node:fs/promises": { readdir: async () => [] },
    "../windows": { queryWindows: () => pending },
  })("src/browsers/firefox.ts");
  const controller = new AbortController();
  const cancelled = assert.rejects(getFirefoxWindows(browser, undefined, controller.signal), { name: "AbortError" });
  controller.abort();
  await new Promise((resolve) => setImmediate(resolve));
  finishNative([]);
  await cancelled;
});

test("identical-title and identical-URL windows pair by a verified process and last-focused native identity", async () => {
  const windows = await loadWindows();
  assert.deepEqual(
    windows.map((window) => [window.id, window.nativeWindowId, window.space]),
    [
      [`${session}:1`, "155", 1],
      [`${session}:2`, "156", 2],
    ],
  );
});

for (const option of ["changedFocus", "changedProcess", "foreignNative"] as const) {
  test(`focus identity is not used when ${option} invalidates the scan`, async () => {
    const windows = await loadWindows({ [option]: true });
    assert.equal(windows.length, 4);
    assert(windows.slice(0, 2).every((window) => window.nativeWindowId === undefined));
  });
}

test("only the profile with unchanged focus can pair by focus when both profiles use window 1", async () => {
  const other = "0123456789abcdef";
  const owners = new Map([
    [session, browserProcess],
    [other, { ...browserProcess, pid: 124 }],
  ]);
  const native = [...owners.values()].map((owner, index) => ({
    id: String(155 + index),
    title: "Pending",
    tabs: [],
    tabListUnavailable: true,
    activeTabUrl: "https://pending.example/",
    browserProcess: owner,
    isLastFocused: true,
  }));
  const checked: string[] = [];
  const { getFirefoxWindows } = createLoader({
    "node:fs/promises": { readdir: async () => [other, session].map((id) => id + ".sock") },
    "./bridge-request": {
      bridgeRequest: async (_path: string, _label: string, id: string, { command }: { command: string }) => {
        const owner = owners.get(id);
        if (command === "status") {
          checked.push(id);
          return { lastFocusedWindowId: 1, focusRevision: id === other ? 5 : 4, browserProcess: owner };
        }
        return [
          {
            id: 1,
            title: "Mail",
            isLastFocused: true,
            focusRevision: 4,
            browserProcess: owner,
            tabs: [{ id: 11, title: "Mail", url: "https://mail.example/" }],
          },
        ];
      },
    },
    "../helpers/browser-helper": { runBrowserHelper: async () => JSON.stringify(native) },
  })("src/browsers/firefox.ts");
  const windows: BrowserWindow[] = await getFirefoxWindows(
    browser,
    native.map((window) => ({
      id: Number(window.id),
      pid: window.browserProcess.pid,
      app: "Zen",
      title: window.title,
      frame: { x: 0, y: 0, w: 800, h: 600 },
    })),
  );
  assert.deepEqual(checked.sort(), [other, session]);
  assert.deepEqual(
    windows.map(({ id, nativeWindowId }) => [id, nativeWindowId]),
    [
      [other + ":1", undefined],
      [session + ":1", "155"],
      ["156", undefined],
    ],
  );
});
