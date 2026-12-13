import Foundation

typealias S = SearchSpaces
let home = S.firstSpace
let work = UUID()
let otherProfile = UUID()
let other = UUID()
let mainFrame = CGRect(x: 0, y: 0, width: 800, height: 600)
let secondFrame = mainFrame.offsetBy(dx: 200, dy: 40)
let mainID = UUID()
let secondID = UUID()
let first = S.Page(title: "Inbox", url: "https://example.org")
let second = S.Page(title: "Project", url: "https://example.org/project")
let old = S.Page(title: "Stale", url: "https://example.org/old")
var saved = S.Saved()
saved.spaces = [.init(id: home, name: "Home", profile: nil), .init(id: work, name: "Work", profile: nil),
                .init(id: other, name: "Work", profile: otherProfile)]
saved.profiles = [.init(id: S.personal, name: "Personal"), .init(id: otherProfile, name: "Other")]
saved.windows = [
  .init(id: mainID, space: home, rows: [:], tucked: nil, frame: NSStringFromRect(mainFrame)),
  .init(id: secondID, space: work, rows: [home.uuidString: .init(tabs: [second]), work.uuidString: .init(tabs: [old])],
        tucked: nil, frame: NSStringFromRect(secondFrame)),
]
saved.sessions = [home: .init(tabs: [first]), work: .init(tabs: [first]), other: .init(tabs: [old])]
let a = S.LiveWindow(id: 1, title: "Main", workspace: "Home", profile: "Personal", pages: [first], current: first, frame: mainFrame)
let b = S.LiveWindow(id: 2, title: "Second", workspace: "Work", profile: "Personal", pages: [old], current: old, frame: secondFrame)
var handles = S.TabHandles()
// Two maximized windows can have the same frame and share pinned tabs.
// Search saves internal pages with a search: URL but scripts them as blank.
var maximized = saved
maximized.sessions[home] = .init(tabs: [first, .init(title: "History", url: "search://history"), second])
maximized.windows = [
  saved.windows[0],
  .init(id: secondID, space: home, rows: [home.uuidString: .init(tabs: [first]), work.uuidString: .init(tabs: [old])],
        tucked: nil, frame: NSStringFromRect(mainFrame)),
]
let full = S.LiveWindow(id: 7, title: "First", workspace: "Home", profile: "Personal",
                        pages: [first, .init(title: "History", url: ""), second], current: first, frame: mainFrame)
let smaller = S.LiveWindow(id: 8, title: "Second", workspace: "Home", profile: "Personal",
                           pages: [first], current: first, frame: mainFrame)
var equalFrameHandles = S.TabHandles()
let equalFrame = equalFrameHandles.snapshot([smaller, full], saved: maximized, launch: "maximized")
precondition(equalFrame.map { $0.currentTabCount } == [1, 3], "Bridge matching must exclude parked tabs")
precondition(equalFrame.map { $0.tabs.filter { $0.workspace == "Work" }.map(\.title) } == [["Stale"], ["Inbox"]],
             "Identical frames must retain the parked tabs of each matching public tab list")
var hiddenFrame = full
hiddenFrame.frame = nil
var cold = S.TabHandles()
precondition(cold.snapshot([hiddenFrame, smaller], saved: maximized, launch: "hidden")[0].tabs.count == 4)
let loadingSibling = S.LiveWindow(id: smaller.id, title: "", workspace: "Home", profile: "Personal",
                                  pages: [], current: nil, frame: mainFrame)
let stable = equalFrameHandles.snapshot([full, loadingSibling], saved: maximized, launch: "maximized")
precondition(stable[0].tabs.map(\.id) == equalFrame[1].tabs.map(\.id),
             "An unreadable sibling cannot expire another window's parked tab handles")
let duplicate = S.LiveWindow(id: 9, title: "Third", workspace: "Home", profile: "Personal",
                             pages: smaller.pages, current: first, frame: mainFrame)
precondition(cold.snapshot([smaller, duplicate], saved: maximized, launch: "duplicates").allSatisfy { $0.tabs.count == 1 })
func rows(_ live: [S.LiveWindow]) -> [S.Window] { handles.snapshot(live, saved: saved, launch: "this launch") }
let initial = rows([a, b])
precondition(initial.map { $0.tabs.map { $0.workspace } } == [["Home", "Work"], ["Work", "Home"]])
precondition(initial.map { $0.tabs.map { $0.title } } == [["Inbox", "Inbox"], ["Stale", "Project"]])
let parked = initial[0].tabs[1]
precondition(parked.index(in: [second]) == nil)
precondition(parked.index(in: [second, first]) == 1)
let renamed = S.Page(title: "Updated title", url: first.url)
precondition(parked.index(in: [renamed]) == nil)
precondition(parked.index(in: [renamed, first]) == 1)
precondition(parked.index(in: [first, first]) == nil)
precondition(Set(initial.flatMap { $0.tabs.map { $0.id } }).count == 4)
precondition(rows([b, a])[1].tabs.map { $0.id } == initial[0].tabs.map { $0.id })
var moved = a
moved.frame = mainFrame.offsetBy(dx: 20, dy: 10)
precondition(rows([moved, b])[0].tabs.map { $0.id } == [initial[0].tabs[0].id])
precondition(rows([a, b])[0].tabs[0].id == initial[0].tabs[0].id)
var swappedA = a, swappedB = b
swappedA.frame = secondFrame
swappedB.frame = mainFrame
for _ in 0..<2 {
  precondition(rows([swappedA, swappedB]).map { $0.tabs.count } == [1, 1],
               "Stale frames must not exchange the saved owners of two live windows")
}
var settled = saved
settled.windows = [
  .init(id: mainID, space: home, rows: [:], tucked: nil, frame: NSStringFromRect(secondFrame)),
  .init(id: secondID, space: work, rows: saved.windows[1].rows, tucked: nil, frame: NSStringFromRect(mainFrame)),
]
let recovered = handles.snapshot([swappedA, swappedB], saved: settled, launch: "this launch")
precondition(recovered.map { $0.tabs.map(\.title) } == initial.map { $0.tabs.map(\.title) })
// Move two windows before the helper's very first scan, while windows.json
// still holds their original frames. A later save must recover both owners.
let secondHome = S.LiveWindow(id: 2, title: "Second", workspace: "Home", profile: "Personal",
                              pages: [second], current: second, frame: mainFrame)
var firstScan = S.TabHandles()
let conflict = firstScan.snapshot([swappedA, secondHome], saved: saved, launch: "cold")
precondition(conflict.map { $0.tabs.count } == [1, 1])
let afterSave = firstScan.snapshot([swappedA, secondHome], saved: settled, launch: "cold")
precondition(afterSave.map { $0.tabs.count } == [2, 2])
precondition(afterSave.map { $0.tabs.first?.id } == conflict.map { $0.tabs.first?.id })
var sharedPins = saved
sharedPins.sessions[home] = .init(tabs: [second])
let samePins = S.LiveWindow(id: 1, title: "Main", workspace: "Home", profile: "Personal",
                            pages: [second], current: second, frame: secondFrame)
var pinsHandles = S.TabHandles()
precondition(pinsHandles.snapshot([samePins, secondHome], saved: sharedPins, launch: "cold pins").allSatisfy { $0.tabs.count == 1 },
             "Shared public URLs and distinct, stale frames cannot establish cold ownership")
var labelsOnly = saved
labelsOnly.sessions[home] = .init(tabs: [.init(title: first.title, url: first.url, name: "Mail")])
var labelsHandles = S.TabHandles()
let labeled = labelsHandles.snapshot([a,b], saved: labelsOnly, launch: "this launch", includeBackground: false)
precondition(labeled[0].tabs.map { $0.title } == ["Mail"])
let square = S.Page(title: first.title, url: first.url, pin: "I")
let listed = S.Page(title: second.title, url: second.url, pin: "P", listed: true)
var pinnedRows = saved
pinnedRows.sessions[home] = .init(tabs: [square])
pinnedRows.sessions[work] = .init(tabs: [square, listed])
let pinTabs = labelsHandles.snapshot([a], saved: pinnedRows, launch: "this launch")[0].tabs
precondition(pinTabs.map { $0.savedPins.count } == [1, 2, 2])
let encodedPins = try JSONEncoder().encode(pinTabs)
precondition(!String(decoding: encodedPins, as: UTF8.self).contains("savedPins"))
let split = S.Row(tabs: [square, listed], splits: [.init(tabs: [0, 1])])
precondition(split.leadingPins.isEmpty)
precondition(S.Row(tabs: [first, square]).leadingPins.isEmpty)
precondition(S.Row(tabs: [listed, square]).leadingPins.isEmpty)
labelsOnly.sessions[home] = .init(tabs: [.init(title: "Different page", url: first.url, name: "Old alias")])
precondition(labelsHandles.snapshot([a,b], saved: labelsOnly, launch: "this launch", includeBackground: false)[0].tabs[0].title == first.title)

let privateFront = S.LiveWindow(id: 3, title: "Search", workspace: nil, profile: nil, pages: [first], current: nil)
precondition(rows([privateFront])[0].tabs.count == 1)
let sameSpace = S.LiveWindow(id: 4, title: "Another", workspace: "Home", profile: "Personal", pages: [first, first], current: first, frame: mainFrame)
let ambiguous = rows([a, sameSpace])
precondition(ambiguous[0].tabs.count == 2 && ambiguous[1].tabs.count == 2)
precondition(ambiguous[1].tabs.allSatisfy { $0.ambiguous })
precondition(ambiguous[1].tabs[0].id != ambiguous[1].tabs[1].id)
let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
defer { try? FileManager.default.removeItem(at: folder) }
func write(_ file: String, _ object: Any) throws {
  try JSONSerialization.data(withJSONObject: object).write(to: folder.appendingPathComponent(file))
}
try write("spaces.json", [["id": home.uuidString, "name": "Home"], ["id": work.uuidString, "name": "Work"]])
try write("windows.json", [["id": mainID.uuidString, "space": home.uuidString, "rows": [:]]])
try write("session-\(work.uuidString).json", ["tabs": [["title": "Background", "url": "https://a:b@example.org"]]])
try write("session-\(other.uuidString).json", ["tabs": [["title": "Deleted Space", "url": "https://old.example"]]])
saved = S.Saved(directory: folder)
let switched = S.LiveWindow(id: 1, title: "Now in Work", workspace: "Work", profile: "Personal", pages: [second], current: second)
try write("session.json", ["tabs": [["title": "Home page", "url": "https://home.example"]]])
saved = S.Saved(directory: folder)
precondition(rows([switched])[0].tabs.map { $0.workspace } == ["Work", "Home"])
precondition(rows([switched])[0].tabs.map { $0.title } == ["Project", "Home page"])
let restored = rows([a])[0]
precondition(restored.tabs.map { $0.workspace } == ["Home", "Work"])
precondition(restored.tabs.map { $0.url } == ["https://example.org", "https://example.org"])
// A website popup has a scripted window but no record in windows.json.
saved.windows = [.init(id: mainID, space: home, rows: [:], tucked: nil, frame: NSStringFromRect(mainFrame))]
let popup = S.LiveWindow(id: 5, title: "Popup", workspace: "Home", profile: "Personal",
                         pages: [first], current: first, frame: secondFrame)
precondition(rows([a, popup]).map { $0.tabs.count } == [2, 1])
precondition(rows([privateFront, popup]).map { $0.tabs.count } == [1, 1])
precondition(rows([popup])[0].tabs.count == 1, "An unsaved popup cannot claim a conflicting stored frame")
let detached = S.Page(title: "In small window", url: "https://example.org/detached", lifted: UUID())
saved.sessions[work] = .init(tabs: [second, detached])
precondition(rows([a])[0].tabs.map { $0.pageTitle } == [first.title, second.title])

// Position and content alone cannot resurrect a handle that disappeared between scans.
let before = rows([a])[0].tabs[0].id
_ = rows([])
let after = rows([a])[0].tabs[0].id
precondition(before != after)
precondition(after == rows([a])[0].tabs[0].id)
let doubled = S.LiveWindow(id: a.id, title: a.title, workspace: a.workspace, profile: a.profile,
                          pages: [first, first], current: first, frame: mainFrame)
precondition(rows([doubled])[0].tabs.allSatisfy { $0.id != after })
precondition(rows([a])[0].tabs[0].id != after, "A surviving duplicate must not inherit a formerly unique handle")
var restarted = S.TabHandles()
precondition(restarted.snapshot([a], saved: saved, launch: "this launch")[0].tabs[0].id != after)

let target = rows([a])[0].tabs[0]
let wasPrivate = S.LiveWindow(id: a.id, title: "Private Tab", workspace: nil, profile: nil,
                              pages: [first], current: nil)
var reordered = S.LiveWindow(id: a.id, title: first.title, workspace: a.workspace, profile: a.profile,
                             pages: [second, first], current: first, selectedIndex: 1)
precondition(target.isSelected(in: reordered, from: wasPrivate))
precondition(target.isSelected(in: reordered, from: a))
reordered.selectedIndex = 0
precondition(!target.isSelected(in: reordered, from: a))
precondition(!target.isSelected(in: wasPrivate, from: a))
let loading = S.LiveWindow(id: a.id, title: a.title, workspace: a.workspace, profile: a.profile,
                           pages: [first, second], current: second, selectedIndex: 1)
let finished = S.LiveWindow(id: a.id, title: renamed.title, workspace: a.workspace, profile: a.profile,
                            pages: [renamed, second], current: renamed, selectedIndex: 0)
precondition(target.isStillListed(in: loading, from: loading))
precondition(!target.isStillListed(in: reordered, from: loading))
precondition(!target.isStillListed(in: finished, from: loading))
let elsewhere = S.LiveWindow(id: a.id, title: a.title, workspace: "Other", profile: a.profile,
                             pages: loading.pages, current: loading.current)
precondition(!target.isStillListed(in: elsewhere, from: loading))
precondition(target.isSelected(in: finished, from: loading, afterActivation: true),
             "Selecting a suspended tab can update its page title")
var displaced = finished
displaced.selectedIndex = 1
precondition(!target.isSelected(in: displaced, from: loading, afterActivation: true))
print("ok")
