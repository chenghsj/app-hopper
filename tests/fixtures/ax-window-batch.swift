import Foundation

// Simulate a single worker so a long queue of slow PIDs also exercises the batch deadline.
var fixtureTime: TimeInterval = 0
func perform(iterations: Int, execute: (Int) -> Void) {
  for index in 0..<iterations { execute(index) }
}
struct NSRunningApplication {
  let isTerminated = false
  let isHidden = false
  init?(processIdentifier: Int32) {}
}
typealias AXUIElement = Int32
enum AXError { case success, noValue, attributeUnsupported, cannotComplete }
let kAXWindowsAttribute = "windows", kAXRoleAttribute = "role", kAXSubroleAttribute = "subrole"
let kAXTitleAttribute = "title", kAXMinimizedAttribute = "minimized"
func AXIsProcessTrusted() -> Bool { true }
func AXUIElementCreateApplication(_ pid: Int32) -> AXUIElement { pid }
func AXUIElementSetMessagingTimeout(_ element: AXUIElement, _ timeout: Float) {}
func AXUIElementCopyAttributeValue(_ pid: AXUIElement, _ key: CFString, _ value: inout CFTypeRef?) -> AXError {
  value = Array(repeating: pid, count: pid == 20 ? 1 : 21) as NSArray
  return .success
}
func AXUIElementCopyMultipleAttributeValues(_ pid: AXUIElement, _ keys: CFArray, _ options: [Int],
                                           _ values: inout CFArray?) -> AXError {
  if pid == 20 {
    values = ["AXWindow", "AXStandardWindow", "Responsive", false] as CFArray
    return .success
  }
  fixtureTime += 0.25
  return .cannotComplete
}
func stringAttr(_ element: AXUIElement, _ attribute: String) -> String {
  fixtureTime += 0.25
  return ""
}
func copyAttr(_ element: AXUIElement, _ attribute: String) -> Any? { nil }
