import test from "node:test";
import { readAsset, runSwiftHarness, swiftFunction } from "./swift-harness.ts";

test("Search requires the exact visible window on an active desktop across displays and full-screen Spaces", () => {
  const source = readAsset("window-spaces.swift");
  runSwiftHarness(`
import Foundation
import CoreGraphics
var displays: [[String: Any]] = [
  ["Current Space": ["id64": 2]],
  ["Current Space": ["ManagedSpaceID": 8, "type": 4]]
]
var visible = true
var reported: CGWindowID = 10
func CGSMainConnectionID() -> Int32 { 1 }
func CGSCopyManagedDisplaySpaces(_ cid: Int32) -> CFArray? { displays as CFArray }
func CGSCopyWindowsWithOptionsAndTags(_ cid: Int32, _ owner: Int32, _ spaces: CFArray,
                                      _ options: UInt32, _ set: inout UInt64, _ clear: inout UInt64) -> CFArray? {
  let ids = spaces as! [Int]
  precondition(!ids.isEmpty)
  return (ids.contains(8) ? [10, 11] : [11]) as CFArray
}
func fixtureWindowInfo(_ options: CGWindowListOption, _ id: CGWindowID) -> Any? {
  precondition(options == .optionIncludingWindow && id == 10)
  return [[kCGWindowNumber as String: reported, kCGWindowIsOnscreen as String: visible] as [String: Any]]
}
${source.slice(source.indexOf("func spaceID(")).replace("CGWindowListCopyWindowInfo(", "fixtureWindowInfo(")}
precondition(isWindowOnActiveDesktop(10))
visible = false
precondition(!isWindowOnActiveDesktop(10))
visible = true
reported = 11
precondition(!isWindowOnActiveDesktop(10))
reported = 10
displays.removeLast()
precondition(!isWindowOnActiveDesktop(10), "A transitional on-screen flag alone is insufficient")
displays = []
precondition(!isWindowOnActiveDesktop(10))
`);
});

test("focus verification processes pending activation updates instead of timing out after a successful switch", () => {
  runSwiftHarness(`
import Foundation
typealias CGWindowID = UInt32
func isFocusedWindow(pid: Int32, windowId: CGWindowID) -> Bool { false }
${swiftFunction(readAsset("window-focus.swift"), "verifyFocusedWindow")}
var observedFocus = false
RunLoop.current.perform { observedFocus = true }
try verifyFocusedWindow(pid: 20, windowId: 10, timeout: 0.15,
  isFocused: { _, _ in observedFocus })
precondition(observedFocus, "A successful activation must be observed while waiting")
`);
});

test("focus verification requires the frontmost process, exact window, and a restored window", () => {
  const source = readAsset("window-focus.swift");
  runSwiftHarness(`
import Foundation
typealias CGWindowID = UInt32
typealias AXUIElement = Int
let kAXFocusedWindowAttribute = "focused"
let kAXMinimizedAttribute = "minimized"
struct Application { var processIdentifier: Int32; var bundleIdentifier: String? }
var activeDesktop = false
func isWindowOnActiveDesktop(_ id: CGWindowID) -> Bool { activeDesktop && id == 10 }
class NSWorkspace {
  static let shared = NSWorkspace()
  var frontmostApplication: Application? = Application(processIdentifier: 20)
}
var focusedWindow: AXUIElement? = 10
var minimized = false
func AXUIElementCreateApplication(_ pid: Int32) -> AXUIElement { Int(pid) }
func AXUIElementSetMessagingTimeout(_ application: AXUIElement, _ timeout: Double) {}
func copyAttr(_ element: AXUIElement, _ attribute: String) -> Any? { focusedWindow }
func windowId(of element: AXUIElement) -> CGWindowID { CGWindowID(element) }
func boolAttr(_ element: AXUIElement, _ attribute: String) -> Bool { minimized }
${swiftFunction(source, "isFocusedWindow")}
${swiftFunction(source, "verifyFocusedWindow")}
precondition(isFocusedWindow(pid: 20, windowId: 10))
precondition(!isFocusedWindow(pid: 21, windowId: 10))
precondition(!isFocusedWindow(pid: 20, windowId: 11))
NSWorkspace.shared.frontmostApplication?.bundleIdentifier = "com.officecommun.search"
precondition(!isFocusedWindow(pid: 20, windowId: 10), "Search can have AX focus on another desktop")
activeDesktop = true
precondition(isFocusedWindow(pid: 20, windowId: 10))
NSWorkspace.shared.frontmostApplication = nil
precondition(!isFocusedWindow(pid: 20, windowId: 10))
NSWorkspace.shared.frontmostApplication = Application(processIdentifier: 20)
focusedWindow = nil
precondition(!isFocusedWindow(pid: 20, windowId: 10))
focusedWindow = 10
minimized = true
precondition(!isFocusedWindow(pid: 20, windowId: 10))

var clock: TimeInterval = 0
var checks = 0
try verifyFocusedWindow(pid: 20, windowId: 10, timeout: 0.1,
  isFocused: { pid, windowId in
    precondition(pid == 20 && windowId == 10)
    checks += 1
    return checks == 3
  }, now: { clock }, pause: { clock += $0 })
precondition(checks == 3 && clock == 0.05, "Wait for asynchronous activation")

clock = 0
do {
  try verifyFocusedWindow(pid: 20, windowId: 10, timeout: 0.1,
    isFocused: { _, _ in false }, now: { clock }, pause: { clock += $0 })
  fatalError("Focus timeout must fail")
} catch {
  precondition(error.localizedDescription.contains("did not become focused"))
  precondition(clock >= 0.1 && clock < 0.13, "Focus verification must stop at its deadline")
}
`);
});
