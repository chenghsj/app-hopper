import assert from "node:assert/strict";
import test from "node:test";
import { findAll, renderer } from "./render-ui.ts";
import { readAsset, runSwiftHarness, swiftFunction } from "./swift-harness.ts";

const instance = {
  pid: 21,
  bundlePath: "/Applications/Google Chrome.app",
  localizedName: "Google Chrome",
  launchTimeMs: 123000,
};

const target = { pid: instance.pid, bundlePath: instance.bundlePath, launchTimeMs: instance.launchTimeMs };

function fixture(instances = [instance]) {
  const requests: unknown[] = [];
  const messages: string[] = [];
  let refreshes = 0;
  const state = { isFromCache: false, confirm: false, response: "quit" };
  const view = renderer(
    {},
    {
      "./use-window-search": {
        useWindowSearch: () => ({
          applications: instances,
          windows: [
            {
              id: 10,
              pid: 21,
              app: "Google Chrome",
              title: "Chrome document",
              bundlePath: instance.bundlePath,
            },
          ],
          metadataByPid: {},
          browserTabs: {},
          browserCounts: {},
          axWindowsByPid: {},
          isFromCache: state.isFromCache,
          refreshWindows() {
            refreshes++;
          },
        }),
      },
      "./helpers/native-helper": {
        runNativeHelper: async (name, args) => {
          requests.push([name, args[0], JSON.parse(args[1])]);
          return state.response;
        },
      },
      "@raycast/api": {
        Icon: { EyeDisabled: "eye-disabled", XMarkCircle: "x-mark-circle" },
        Alert: { ActionStyle: { Destructive: "destructive" } },
        confirmAlert: async ({ title }) => {
          messages.push(title);
          return state.confirm;
        },
        showToast: async ({ title }) => messages.push(title),
      },
      "@raycast/utils": {
        showFailureToast: async (_error, { title }) => messages.push(title),
      },
    },
  );
  const actions = () =>
    findAll(view.render(), (node) => node.type === view.ui.Action || node.type === view.ui.Action.Push);
  const quit = () => actions().filter((node) => node.props.title === "Quit Application");
  return { state, view, requests, messages, actions, quit, refreshes: () => refreshes };
}

test("live app rows offer Hide, Quit and Force Quit with standard icons and shortcuts", async () => {
  const f = fixture();
  f.state.isFromCache = true;
  assert.equal(
    f.actions().some((a) => /^(Hide|Quit|Force Quit) Application$/.test(a.props.title)),
    false,
  );
  f.state.isFromCache = false;
  const actions = f.actions();
  assert.deepEqual(
    actions.map((a) => a.props.title),
    [
      "Show Browser Tabs and Windows",
      "Refresh List",
      "Hide Application",
      "Quit Application",
      "Force Quit Application",
      "Manage Browser Integrations",
    ],
  );
  assert.deepEqual(
    actions.slice(2, 5).map(({ props }) => [props.icon, props.shortcut, props.style]),
    [
      ["eye-disabled", { modifiers: ["cmd"], key: "h" }, undefined],
      ["x-mark-circle", { modifiers: ["ctrl", "shift"], key: "q" }, "destructive"],
      ["x-mark-circle", { modifiers: ["ctrl", "opt", "shift"], key: "q" }, "destructive"],
    ],
  );
  f.view.render().props.onSearchTextChange("chrome");
  assert.equal(f.quit().length, 1);
  const quit = f.quit()[0].props.onAction;
  await Promise.all([quit(), quit()]);
  assert.deepEqual(f.requests, [["macos-application", "quit", [target]]]);
  assert.deepEqual(f.messages, ["Google Chrome has quit"]);
  assert.equal(f.refreshes(), 1);
  assert.equal(f.view.render().props.searchText, "chrome");
  f.view.render().props.onSearchTextChange("document");
  assert.equal(
    f.actions().some((a) => /^(Hide|Quit|Force Quit) Application$/.test(a.props.title)),
    false,
  );
});

test("Hide keeps the app running and refreshes without prompting or quitting", async () => {
  const f = fixture();
  f.state.response = "hidden";
  await f
    .actions()
    .find((a) => a.props.title === "Hide Application")!
    .props.onAction();
  assert.deepEqual(f.requests, [["macos-application", "hide", [target]]]);
  assert.deepEqual(f.messages, ["Google Chrome is hidden"]);
  assert.equal(f.refreshes(), 1);
});

test("Force Quit always requires explicit confirmation for the selected application", async () => {
  const f = fixture();
  const force = f.actions().find((a) => a.props.title === "Force Quit Application")!.props.onAction;
  await force();
  assert.deepEqual(f.messages, ["Force Quit Google Chrome?"]);
  assert.deepEqual(f.requests, []);
  assert.equal(f.refreshes(), 0);
  f.state.confirm = true;
  await force();
  assert.deepEqual(f.requests, [["macos-application", "force-quit", [target]]]);
  assert.equal(f.refreshes(), 1);
});

test("grouped instances require confirmation and cancellation does not quit any process", async () => {
  const instances = [instance, { ...instance, pid: 22 }];
  const f = fixture(instances);
  await f.quit()[0].props.onAction();
  assert.match(f.messages[0], /2 Instances of Google Chrome/);
  assert.deepEqual(f.requests, []);
  assert.equal(f.refreshes(), 0);
  f.state.confirm = true;
  await f.quit()[0].props.onAction();
  assert.deepEqual(f.requests, [["macos-application", "quit", [target, { ...target, pid: 22 }]]]);
  assert.equal(f.refreshes(), 1);
});

test("a pending or failed quit refreshes live state without claiming the app exited", async () => {
  const f = fixture();
  f.state.response = "pending";
  await f.quit()[0].props.onAction();
  f.state.response = "unexpected";
  await f.quit()[0].props.onAction();
  f.state.response = "quit";
  await f.quit()[0].props.onAction();
  assert.deepEqual(f.messages, [
    "Google Chrome is still running",
    "Unable to quit Google Chrome",
    "Google Chrome has quit",
  ]);
  assert.equal(f.refreshes(), 3);
});

test("native quit verifies the entire group and observes real exits even when AppKit reports stale state", () => {
  const action = swiftFunction(readAsset("application-actions.swift"), "handleApplicationAction");
  const result = runSwiftHarness(String.raw`
    import Foundation
    var requests: [Int32] = []
    var hidden: [Int32] = []
    var forced: [Int32] = []
    class NSRunningApplication {
      enum Policy { case regular, accessory }
      let pid: Int32
      let isTerminated = false
      let input = Pipe()
      lazy var child: Process = {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/cat")
        process.standardInput = input
        try! process.run()
        return process
      }()
      var processIdentifier: Int32 {
        pid == 4 ? ProcessInfo.processInfo.processIdentifier : child.processIdentifier
      }
      var activationPolicy: Policy { pid == 3 ? .accessory : .regular }
      var bundleURL: URL? { URL(fileURLWithPath: "/Editor.app") }
      var launchDate: Date? { Date(timeIntervalSince1970: 123) }
      init?(processIdentifier: Int32) {
        guard processIdentifier != 99 else { return nil }
        pid = processIdentifier
      }
      var isHidden: Bool { pid == 5 }
      func hide() -> Bool {
        hidden.append(pid)
        // AppKit can hide an app even when the request returns false.
        return false
      }
      func forceTerminate() -> Bool {
        forced.append(pid)
        input.fileHandleForWriting.closeFile()
        return true
      }
      func terminate() -> Bool {
        requests.append(pid)
        if pid == 4 { return false }
        // Closing stdin lets only this test's child exit normally.
        input.fileHandleForWriting.closeFile()
        return true
      }
    }
    func isHiddenViaAccessibility(_ app: NSRunningApplication) -> Bool {
      hidden.contains(app.pid)
    }
    ${action}
    func target(_ pid: Int, _ time: Int = 123000, _ path: String = "/Editor.app") -> String {
      #"{"pid":\#(pid),"launchTimeMs":\#(time),"bundlePath":"\#(path)"}"#
    }
    for other in [target(99), target(0), target(3), target(2, 1), target(2, 123000, "/Other.app"), target(1)] {
      do {
        try handleApplicationAction(args: ["quit", "[" + target(1) + "," + other + "]"])
        fatalError("Unverified group")
      } catch {}
      precondition(requests.isEmpty)
    }
    do {
      try handleApplicationAction(args: ["quit", "[" + target(4) + "]"])
      fatalError("The app rejected the request")
    } catch {}
    try handleApplicationAction(args: ["quit", "[" + target(1) + "," + target(2) + "]"])
    try handleApplicationAction(args: ["hide", "[" + target(1) + "," + target(5) + "]"])
    try handleApplicationAction(args: ["force-quit", "[" + target(2) + "]"])
    precondition(requests == [4, 1, 2])
    precondition(hidden == [1])
    precondition(forced == [2])
  `);
  assert.equal(result.trim(), "quit\nhidden\nquit");
});
