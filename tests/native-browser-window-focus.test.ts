import assert from "node:assert/strict";
import test from "node:test";
import { readAsset, readFixture, runSwiftHarness } from "./swift-harness.ts";

// Compile the entire production module against a fake OS, including its real asynchronous verifier.
const focusModule = readAsset("window-focus.swift").replace(/^import (AppKit|ApplicationServices)\n/gm, "");

test("Search recovers when a tab activates but the first window raise leaves macOS on the original desktop", () => {
  const result = runSwiftHarness(
    [
      readFixture("native-browser-window-focus.swift"),
      focusModule,
      `search = true
      onActiveDesktop = false
      requiredRaises = 2
      try focusWindow(targetWindow, pid: 20, windowId: 10, setFocused: true)
      print("window", focusedWindow?.id ?? 0, "visible", onActiveDesktop, "raises", events.filter { $0 == "raise" }.count)`,
    ].join("\n"),
  );
  assert.equal(result.trim(), "window 10 visible true raises 2");
});

test("a browser recovers when another application keeps the foreground after the first raise", () => {
  const result = runSwiftHarness(
    [
      readFixture("native-browser-window-focus.swift"),
      focusModule,
      `requiredActivations = 2
      try focusWindow(targetWindow, pid: 20, windowId: 10)
      print("window", focusedWindow?.id ?? 0, "active", activePid == 20, "raises", events.filter { $0 == "raise" }.count)`,
    ].join("\n"),
  );
  assert.equal(result.trim(), "window 10 active true raises 2");
});

test("a browser fails after one retry if it never becomes the active application", () => {
  const result = runSwiftHarness(
    [
      readFixture("native-browser-window-focus.swift"),
      focusModule,
      `requiredActivations = 3
      do {
        try focusWindow(targetWindow, pid: 20, windowId: 10)
        print("unexpected success")
      } catch {
        print(error.localizedDescription, events.filter { $0 == "raise" }.count)
      }`,
    ].join("\n"),
  );
  assert.match(result.trim(), /did not become focused.* 2$/);
});

test("Search fails after one retry if the focused window never reaches the active desktop", () => {
  const result = runSwiftHarness(
    [
      readFixture("native-browser-window-focus.swift"),
      focusModule,
      `search = true
      onActiveDesktop = false
      requiredRaises = 3
      do {
        try focusWindow(targetWindow, pid: 20, windowId: 10, setFocused: true)
        print("unexpected success")
      } catch {
        print(error.localizedDescription, events.filter { $0 == "raise" }.count)
      }`,
    ].join("\n"),
  );
  assert.match(result.trim(), /did not become focused.* 2$/);
});

test("Search waits for a delayed desktop change without raising the same window twice", () => {
  const result = runSwiftHarness(
    [
      readFixture("native-browser-window-focus.swift"),
      focusModule,
      `search = true
      onActiveDesktop = false
      requiredRaises = 2
      _ = Timer.scheduledTimer(withTimeInterval: 0.12, repeats: false) { _ in onActiveDesktop = true }
      try focusWindow(targetWindow, pid: 20, windowId: 10, setFocused: true)
      print(onActiveDesktop, events.filter { $0 == "raise" }.count)`,
    ].join("\n"),
  );
  assert.equal(result.trim(), "true 1");
});

for (const mode of ["browser", "firefox", "application"]) {
  test(`${mode} restores and focuses the exact window after activation restores the previous key window`, () => {
    const options = mode === "firefox" ? ", unhide: false" : mode === "application" ? ", setFocused: true" : "";
    const expected = ["restore", ...(mode === "firefox" ? [] : ["unhide"]), "activate", "raise", "main"];
    if (mode === "application") expected.push("focused");
    runSwiftHarness(
      [
        readFixture("native-browser-window-focus.swift"),
        focusModule,
        `try focusWindow(targetWindow, pid: 20, windowId: 10${options})
        precondition(events == ${JSON.stringify(expected)})
        precondition(isFocusedWindow(pid: 20, windowId: 10), "Wait for the foreground process and exact target")
        precondition(!targetWindow.minimized, "Restore before activation")`,
      ].join("\n"),
    );
  });
}

test("the complete focus operation fails when raising leaves another window focused", () => {
  runSwiftHarness(
    [
      readFixture("native-browser-window-focus.swift"),
      focusModule,
      `raiseSucceeds = false
      do {
        try focusWindow(targetWindow, pid: 20, windowId: 10)
        fatalError("An activation request alone must not report success")
      } catch {
        precondition(error.localizedDescription.contains("did not become focused"))
      }
      precondition(focusedWindow?.id == 11)`,
    ].join("\n"),
  );
});
