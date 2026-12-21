import type { Window as NativeWindow } from "../src/windows";
import assert from "node:assert/strict";
import test from "node:test";
import { fixturePath, readAsset, readFixture, swiftFunction, runSwiftHarness } from "./swift-harness.ts";

function discoveryHarness(main: string) {
  const source = readAsset("macos-windows.swift");
  return runSwiftHarness(
    [
      readFixture("native-window-discovery.swift"),
      swiftFunction(readAsset("browser-accessibility.swift"), "windowId"),
      swiftFunction(readAsset("browser-accessibility.swift"), "probeAXWindows").replaceAll(
        "ProcessInfo.processInfo.systemUptime",
        "fixtureTime",
      ),
      swiftFunction(source, "discoverAXWindowElements"),
      main,
    ].join("\n"),
  );
}

for (const route of ["windows", "main", "focused", "remote"]) {
  test(`native discovery bounds the first window query from ${route} Accessibility references`, () => {
    discoveryHarness(`
      route = "${route}"
      let found = discoverAXWindowElements(pid: 20, expectedWindowIds: [10])
      precondition(found[10] != nil, "Keep the discovered window")
      precondition(queriedElements == [1], "Resolve the expected window without unnecessary scanning")
    `);
  });
}

test("off-space accessory scans skip probes only after a successful empty read and no direct windows", () => {
  discoveryHarness(`
    route = "remote"
    let empty = discoverAXWindowElements(pid: 20, expectedWindowIds: [10], skipProbesIfWindowListEmpty: true)
    precondition(empty.isEmpty && queriedElements.isEmpty, "Avoid the 250-element scan")
    for source in ["failed", "main", "focused", "windows"] {
      route = source
      queriedElements.removeAll()
      let result = discoverAXWindowElements(pid: 20, expectedWindowIds: [10], skipProbesIfWindowListEmpty: true)
      precondition(result[10] != nil && queriedElements == [1])
    }
  `);
});

test("native discovery stops slow token scanning and keeps windows already found", () => {
  discoveryHarness(`
    route = "slow"
    requireElementTimeout = false
    let found = discoverAXWindowElements(pid: 20, expectedWindowIds: [10, 11])
    precondition(found[10] != nil, "Retain the responsive window when another reference is unavailable")
    precondition(found[11] == nil)
    precondition(fixtureTime < 2, "Slow token queries must not exhaust the ten-second command timeout")
    precondition(queriedElements.count < 20, "Stop probing after the discovery budget expires")
  `);
});

test("slow AX scans fail per PID and preserve responsive windows within the shared helper timeout", () => {
  const source = readAsset("macos-windows.swift");
  const output = runSwiftHarness(
    [
      readFixture("ax-window-batch.swift"),
      source.slice(source.indexOf("struct AXFallbackWindowOutput"), source.indexOf("func copyAttr")),
      swiftFunction(source, "readProcessAXWindows"),
      swiftFunction(source, "handleAXWindows"),
      `print(String(decoding: try handleAXWindows(args: ["30", "20"] + (31...50).map(String.init)), as: UTF8.self))
      print(fixtureTime)`,
    ]
      .join("\n")
      .replaceAll("ProcessInfo.processInfo.systemUptime", "fixtureTime")
      .replace("DispatchQueue.concurrentPerform", "perform"),
  );
  const [json, elapsed] = output.trim().split("\n");
  const batch = JSON.parse(json);
  assert(Number(elapsed) < 10, `AX discovery consumed ${elapsed}s of the 10s helper timeout`);
  assert.equal(batch[30], null, "An incomplete scan must not look like a successful empty result");
  assert.equal(batch[20][0].title, "Responsive");
  assert.equal(batch[50], null);
});

test("native focus resolves a hidden window by ID and rejects closed or reassigned windows", () => {
  const resolveOwner = swiftFunction(readAsset("macos-windows.swift"), "resolveOwnerPid")
    .replaceAll("CGWindowListCopyWindowInfo(", "fixtureWindowInfo(")
    .replaceAll("CGWindowListCreateDescriptionFromArray(", "fixtureDescriptions(");
  runSwiftHarness(
    [
      "import Foundation\nimport CoreGraphics",
      `var entries: [[String: Any]] = [[kCGWindowNumber as String: 10, kCGWindowOwnerPID as String: 20]]
      var lookups = 0
      func fixtureWindowInfo(_ options: CGWindowListOption, _ relative: CGWindowID) -> Any? {
        precondition(options == .optionIncludingWindow && relative == 10, "Do not enumerate the desktop")
        return [] // A hidden window can be absent from this list.
      }
      func fixtureDescriptions(_ ids: CFArray) -> Any? {
        precondition(CFArrayGetCount(ids) == 1, "Focus must only inspect the selected window")
        precondition(UInt(bitPattern: CFArrayGetValueAtIndex(ids, 0)) == 10)
        lookups += 1
        return entries
      }`,
      resolveOwner,
      `precondition(resolveOwnerPid(for: 10, explicitPid: 20) == 20, "A hidden window must stay on the native focus path")
      precondition(lookups == 1, "Validate the supplied process instead of trusting a cached identity")
      entries = [[kCGWindowNumber as String: 11, kCGWindowOwnerPID as String: 20]]
      precondition(resolveOwnerPid(for: 10, explicitPid: 20) == nil, "Reject a different window in the same process")
      entries = [[kCGWindowNumber as String: 10, kCGWindowOwnerPID as String: 99]]
      precondition(resolveOwnerPid(for: 10, explicitPid: 20) == nil, "Never focus a window reused by another process")
      precondition(resolveOwnerPid(for: 10, explicitPid: nil) == 99)
      entries = []
      precondition(resolveOwnerPid(for: 10, explicitPid: 20) == nil, "A closed window must fail before AX discovery")`,
    ].join("\n"),
  );
});

test("companion window focus rejects a reused ID owned by another application before AX discovery", () => {
  runSwiftHarness(
    [
      "import Foundation\nstruct NativeWindowInput {}",
      "var ownerPid: Int32? = 20; var discoveries = 0",
      "func resolveOwnerPid(for id: CGWindowID, explicitPid: Int32?) -> Int32? { ownerPid }",
      `func discoverAXWindowElements(pid: Int32, expectedWindowIds: Set<CGWindowID>, maxElementId: UInt64, verifyRoleForDirectCandidates: Bool) -> [CGWindowID: AXUIElement] {
        discoveries += 1
        return [10: window]
      }`,
      swiftFunction(readAsset("macos-windows.swift"), "handleFocus"),
      `try handleFocus(args: ["10", "", "Test Browser", "/Applications/Test Browser.app"])
      precondition(discoveries == 1 && focusRequests.count == 1)
      fixtureAppPath = "/Applications/Other.app"
      do {
        try handleFocus(args: ["10", "", "Test Browser", "/Applications/Test Browser.app"])
        fatalError("A reused window ID must not activate another browser bundle")
      } catch {}
      fixtureAppName = "Other"
      do {
        try handleFocus(args: ["10", "", "Test Browser"])
        fatalError("Without a bundle path, validate the live app name")
      } catch {}
      ownerPid = nil
      do {
        try handleFocus(args: ["10", "", "Test Browser"])
        fatalError("A closed window must fail")
      } catch {}
      precondition(discoveries == 1 && focusRequests.count == 1, "Reject changed owners before AX or activation")`,
    ].join("\n"),
    [fixturePath("tab-identity-support.swift")],
  );
});

test("native list retains minimized dialogs and off-space apps without exposing utility windows", () => {
  const source = readAsset("macos-windows.swift");
  const types = source.slice(source.indexOf("struct WindowFrame"), source.indexOf("func copyAttr"));
  // Replace only OS discovery calls; execute the production list pipeline and types.
  const list = swiftFunction(source, "handleList")
    .replaceAll("CGWindowListCopyWindowInfo(", "fixtureWindowInfo(")
    .replaceAll("NSRunningApplication(", "FixtureApplication(");
  const main = [
    "import AppKit\nimport ApplicationServices\nimport CoreGraphics\nimport Foundation",
    types,
    list,
    "try handleList()",
    'precondition(skipEmptyPids == [80], "Preserve probes for regular, hidden and cross-Space windows")',
  ].join("\n");
  const windows: NativeWindow[] = JSON.parse(runSwiftHarness(main, [fixturePath("native-windows-support.swift")]));
  assert.deepEqual(
    windows.map((window) => window.id).sort((a, b) => a - b),
    [10, 11, 12, 17, 20, 22, 23, 25, 26],
    "minimized/hidden dialogs and off-space app records must survive; utility, transparent and tiny windows must not",
  );
  assert.equal(windows.find((window) => window.id === 10)!.space, 0);
  assert.equal(windows.find((window) => window.id === 12)!["has-ax-reference"], true);
  assert.equal(windows.find((window) => window.id === 17)!["has-ax-reference"], false);
  assert.equal(windows.find((window) => window.id === 20)!["has-ax-reference"], false);
  assert.equal(windows.find((window) => window.id === 22)!.subrole, "AXDialog");
  assert.equal(windows.find((window) => window.id === 25)!.space, 0);
  assert.equal(windows.find((window) => window.id === 25)!["has-ax-reference"], false);
  assert.equal(windows.find((window) => window.id === 10)!.isMinimized, true);
  assert.equal(windows.find((window) => window.id === 10)!.frontOrder, 0);
  assert.equal(windows.find((window) => window.id === 12)!.isHidden, true);
  assert.equal(windows.find((window) => window.id === 25)!.isMinimized, undefined);
});

test("application-scoped native discovery rejects unrelated owners before Accessibility queries", () => {
  const source = readAsset("macos-windows.swift");
  const types = source.slice(source.indexOf("struct WindowFrame"), source.indexOf("func copyAttr"));
  const list = swiftFunction(source, "handleList")
    .replaceAll("CGWindowListCopyWindowInfo(", "fixtureWindowInfo(")
    .replaceAll("NSRunningApplication(", "FixtureApplication(");
  const output = runSwiftHarness(
    [
      "import AppKit\nimport ApplicationServices\nimport CoreGraphics\nimport Foundation",
      types,
      list,
      "func handleApplications() throws {}\nfunc handleFocus(args: [String]) throws {}",
      swiftFunction(source, "run"),
      `try run(args: ["list", "Test", "/Applications/Target.app"])
    precondition(discoveredPids == [20], "Only the requested application's owners may receive AX queries")
    discoveredPids.removeAll()
    otherOwnerName = "Other"
    try run(args: ["list", "Test"])
    precondition(discoveredPids == [20], "Name-only browser configs must also skip unrelated owners")
    discoveredPids.removeAll()
    try run(args: ["list", "Test", "/Applications/Other.app"])
    precondition(discoveredPids.isEmpty, "A mismatched bundle path must fail before AX discovery")`,
    ].join("\n"),
    [fixturePath("native-windows-support.swift")],
  );
  const [windows, byName, mismatched] = output
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as NativeWindow[]);
  assert.deepEqual(
    windows.map((window) => window.id).sort((a, b) => a - b),
    [10, 11],
  );
  assert.deepEqual(byName, windows);
  assert.deepEqual(mismatched, []);
});

test("PID and bundle-scoped refresh filters owners before Accessibility queries regardless of localized app name", () => {
  const source = readAsset("macos-windows.swift");
  const types = source.slice(source.indexOf("struct WindowFrame"), source.indexOf("func copyAttr"));
  const list = swiftFunction(source, "handleList")
    .replaceAll("CGWindowListCopyWindowInfo(", "fixtureWindowInfo(")
    .replaceAll("NSRunningApplication(", "FixtureApplication(");
  const scoped = swiftFunction(source, "handleScopedWindows");
  const output = runSwiftHarness(
    [
      "import AppKit\nimport ApplicationServices\nimport CoreGraphics\nimport Foundation",
      types,
      list,
      scoped,
      `try handleScopedWindows(args: ["", "30"])
      precondition(discoveredPids == [30], "PID-scoped refresh must only AX-query the requested PID")
      discoveredPids.removeAll()
      try handleScopedWindows(args: ["/Applications/Target.app", "30"])
      precondition(discoveredPids == [20], "Match new bundle PIDs and exclude reused PIDs before AX discovery")`,
    ].join("\n"),
    [fixturePath("native-windows-support.swift")],
  );
  const [byPid, byBundle] = output
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as NativeWindow[]);
  assert.deepEqual(
    byPid.map((window) => window.id),
    [12],
  );
  assert.deepEqual(
    byBundle.map((window) => window.id).sort((a, b) => a - b),
    [10, 11],
  );
});
