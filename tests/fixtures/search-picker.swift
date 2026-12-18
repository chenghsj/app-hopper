import Foundation

typealias Strip = SearchTabStrip
// Hiding Search suppresses its offscreen Space animation. Never hide a
// visible, fullscreen, minimized, unknown or additional window.
func offscreen(_ visible: Bool? = false, ids: [UInt32] = [10], active: Bool = false,
               hidden: Bool = false, minimized: Bool = false, fullscreen: Bool = false) -> Bool {
  SearchBrowserHelper.canSkipSpaceAnimation(windowID: 10, windowIDs: ids, onScreen: visible,
                                           active: active, hidden: hidden, minimized: minimized, fullscreen: fullscreen)
}
precondition(offscreen())
precondition(offscreen(ids: []), "AX omits the verified off-desktop window from its visible list")
precondition(!offscreen(true) && !offscreen(nil) && !offscreen(ids: [10, 11]) && !offscreen(ids: [11]))
precondition(!offscreen(active: true) && !offscreen(hidden: true))
precondition(!offscreen(minimized: true) && !offscreen(fullscreen: true))
let denial = NSError(domain: "SearchBrowser", code: -1743)
let native = [NativeWindowInput(id: 10, pid: 42, space: 1, title: "First", documentUrl: nil),
              NativeWindowInput(id: 11, pid: 42, space: 2, title: "Second", documentUrl: nil),
              NativeWindowInput(id: 12, pid: 43, space: 1, title: "Foreign", documentUrl: nil)]
let denied = try SearchBrowserHelper.listWindows(native: native, pid: 42) { throw denial }
precondition(denied.map(\.id) == ["10", "11"] && denied.allSatisfy { $0.tabs.isEmpty && $0.windowOnlyPID == 42 })
precondition(denied.allSatisfy { $0.noPublicTabs != true })
let visible = SearchSpaces.Window(id: "10", title: "Public", tabs: [])
let mixed = try SearchBrowserHelper.listWindows(native: native, pid: 42) { [visible] }
precondition(mixed.map(\.id) == ["10", "11"] && mixed[0].windowOnlyPID == nil)
precondition(mixed[1].windowOnlyPID == 42 && mixed[1].noPublicTabs == true && mixed[1].tabs.isEmpty)
precondition(mixed[1].title == "Search" && mixed[1].space == 2)
do {
  _ = try SearchBrowserHelper.listWindows(native: [], pid: 42) { throw denial }
  preconditionFailure("Keep the permission error if there are no native window targets")
} catch { precondition((error as NSError).code == -1743) }
let address = Strip.displayAddress("https://www.example.org/issue/2?view=all")
let untitled = SearchSpaces.Tab(id: "target", title: "", url: "https://www.example.org/issue/2?view=all",
                                workspace: nil, pageTitle: "", ambiguous: false)
precondition(Strip.matchesCaption(address, tab: untitled))
precondition(!Strip.matchesCaption("Another page", tab: untitled))
let titled = SearchSpaces.Tab(id: "target", title: "Ticket", url: untitled.url, workspace: nil,
                              pageTitle: "Ticket", ambiguous: false)
precondition(!Strip.matchesCaption(address, tab: titled))
precondition(address == "example.org/issue/2")
// A failed public navigation can leave just one private candidate at the committed URL.
let privateMenu = [("Pin", false), ("Site Information…", true)]
precondition(Strip.publicSelectionIndex(in: privateMenu) == nil)
precondition(Strip.publicSelectionIndex(in: [("Site Information…", true)]) == nil)
precondition(Strip.publicSelectionIndex(in: [("Pin", true), ("Site Information…", true)]) == 1)
precondition(Strip.publicSelectionIndex(in: [("Site Information…", true), ("Unpin", true)]) == 0)
precondition(Strip.publicSelectionIndex(in: [("Pin Split View", true), ("Site Information…", true)]) == 1)
precondition(Strip.publicSelectionIndex(in: [("Pin Split View", false), ("Site Information…", true)]) == nil)
precondition(Strip.isAddressEditorValue("127.0.0.1:1234/page", for: "http://127.0.0.1:1234/page"))
precondition(!Strip.isAddressEditorValue("page", for: "http://example.org/page"))

// Search 1.0.28 exposes a single unnamed image for a square pin. Each row
// below it has a separate favicon and text, both with the same tab menu.
let home = SearchSpaces.Page(title: "Home", url: "https://example.org/", pin: "H")
let issue = SearchSpaces.Page(title: titled.title, url: titled.url, pin: "T")
let listed = SearchSpaces.Page(title: "Project", url: "https://example.org/other", pin: "P", listed: true)
let ordinary = SearchSpaces.Page(title: "News", url: "https://example.org/news")
let pages = [home, issue, listed, ordinary]
func item(_ title: String, _ x: Int, _ y: Int, _ width: Int) -> Strip.Item {
  .init(label: title, frame: CGRect(x: x, y: y, width: width, height: 20), image: title.isEmpty)
}
let strip = [item("", 0, 0, 70), item("", 75, 0, 70),
             item("", 0, 40, 16), item("Project", 22, 40, 100),
             item("", 0, 70, 16), item("News", 22, 70, 100)]
var pinned = titled
pinned.savedPins = [home, issue, listed]
precondition(Strip.target(pinned, pages: pages, items: strip) == .init(index: 1, kind: .square))
precondition(Strip.target(pinned, pages: [issue, home, listed, ordinary], items: strip) == nil)
precondition(Strip.target(pinned, pages: pages, items: Array(strip.dropFirst())) == nil)
precondition(Strip.target(pinned, pages: pages, items: [strip[0]] + strip) == nil)
let news = SearchSpaces.Tab(id: "regular", title: ordinary.title, url: ordinary.url, workspace: nil,
                            pageTitle: ordinary.title, ambiguous: false)
precondition(Strip.target(news, pages: pages, items: strip) == .init(index: 5, kind: .label))
precondition(Strip.target(news, pages: pages, items: strip + [strip[5]]) == nil)
precondition(Strip.target(news, pages: pages + [.init(title: "News", url: home.url)], items: strip) == nil)
precondition(Strip.publicSelectionIndex(in: [("Pin", true), ("Site Information…", true)], kind: .square) == nil)
precondition(Strip.publicSelectionIndex(in: [("Unpin", true), ("Change Letter", true), ("Site Information…", true)], kind: .square) == 2)
let another = SearchSpaces.Page(title: "Another project", url: "https://example.org/second", pin: "A", listed: true)
let shortened = Array(strip.prefix(3)) + [item("Example", 22, 40, 100), item("", 0, 70, 16), item("Example", 22, 70, 100)]
let rowTab = SearchSpaces.Tab(id: "row", title: another.title, url: another.url, workspace: nil,
                              pageTitle: another.title, ambiguous: false, savedPins: [home, issue, listed, another])
let rowPages = [home, issue, listed, another]
precondition(Strip.target(rowTab, pages: rowPages, items: shortened) == .init(index: 5, kind: .listed))
precondition(Strip.target(rowTab, pages: rowPages, items: shortened + Array(strip.suffix(2))) == nil)
precondition(Strip.target(rowTab, pages: [home, issue, another, listed], items: shortened) == nil)
precondition(Strip.publicSelectionIndex(in: [("Pin", true), ("Site Information…", true)], kind: .listed) == nil)
precondition(Strip.publicSelectionIndex(in: [("Unpin", true), ("Show as Square", true), ("Site Information…", true)], kind: .listed) == 2)
let custom = SearchSpaces.Tab(id: "custom", title: "My shortcut", url: ordinary.url, workspace: nil,
                              pageTitle: ordinary.title, ambiguous: false)
precondition(Strip.target(custom, pages: pages, items: [item("My shortcut", 25, 50, 110)])?.index == 0)
precondition(Strip.target(custom, pages: pages, items: [item("My shortcut extra", 25, 50, 110)]) == nil)
precondition(Strip.isAddressEditorValue("www.example.org", for: "https://www.example.org/"))

let reversedRows = Array(shortened.prefix(2)) + Array(shortened.suffix(2)) + Array(shortened[2...3])
let repeatedRow = Array(shortened.prefix(4)) + Array(shortened[2...3])
let reversedTarget = Strip.target(rowTab, pages: rowPages, items: reversedRows)
let repeatedTarget = Strip.target(rowTab, pages: rowPages, items: repeatedRow)

// AppleScript reports the original titles. Only the saved row knows the aliases.
func targets(_ savedPages: [SearchSpaces.Page], items: [Strip.Item]) -> [Strip.Target?] {
  targets(SearchSpaces.Row(tabs: savedPages), items: items)
}
func listedTabs(_ row: SearchSpaces.Row) -> (tabs: [SearchSpaces.Tab], live: [SearchSpaces.Page]) {
  let space = SearchSpaces.firstSpace
  var saved = SearchSpaces.Saved()
  saved.spaces = [.init(id: space, name: "Home", profile: nil)]
  saved.profiles = [.init(id: SearchSpaces.personal, name: "Personal")]
  saved.windows = [.init(id: UUID(), space: space, rows: [:], tucked: nil, frame: nil)]
  saved.sessions[space] = row
  let live = row.tabs.map { SearchSpaces.Page(title: $0.title, url: $0.url) }
  let window = SearchSpaces.LiveWindow(id: 1, title: "", workspace: "Home", profile: "Personal",
                                       pages: live, current: live.first)
  var handles = SearchSpaces.TabHandles()
  return (handles.snapshot([window], saved: saved, launch: "fixture")[0].tabs, live)
}
func targets(_ row: SearchSpaces.Row, items: [Strip.Item]) -> [Strip.Target?] {
  let (tabs, live) = listedTabs(row)
  return tabs.map { Strip.target($0, pages: live, items: items) }
}
func collapsedGroups(_ row: SearchSpaces.Row) -> [String?] {
  let (tabs, live) = listedTabs(row)
  return tabs.map { Strip.collapsedGroup(of: $0, pages: live)?.name }
}
// The second caption looks exactly like the first public title.
let sameSite = [SearchSpaces.Page(title: "example.org", url: "https://example.org/course", pin: "C", listed: true),
                SearchSpaces.Page(title: "example.org: News", url: "https://example.org/news", pin: "N", listed: true)]
let sameSiteRows = [item("", 0, 40, 16), item("Course", 22, 40, 100),
                    item("", 0, 70, 16), item("example.org", 22, 70, 100)]
precondition(targets(sameSite, items: sameSiteRows) == [.init(index: 1, kind: .listed), .init(index: 3, kind: .listed)])
precondition(targets(sameSite, items: Array(sameSiteRows.suffix(2))) == [nil, nil])

var renamedPin = another
renamedPin.name = "Project"
let aliasedRows = [item("", 0, 40, 16), item("Example", 22, 40, 100),
                   item("", 0, 70, 16), item("Project", 22, 70, 100)]
let pins = targets([listed, renamedPin], items: aliasedRows)
let uncertainPin = SearchSpaces.Tab(id: "first", title: listed.title, url: listed.url, workspace: nil,
                                    pageTitle: listed.title, ambiguous: false, savedPins: [listed, renamedPin])
let scriptPages = [listed, another].map { SearchSpaces.Page(title: $0.title, url: $0.url) }
let dashboards = targets([.init(title: "Dashboard", url: listed.url, name: "Work"),
                          .init(title: "Dashboard", url: another.url, name: "Home")],
                         items: [item("Home", 22, 40, 100), item("Work", 22, 70, 100)])
let duplicateAliases = targets([.init(title: "A", url: listed.url, name: "Same"),
                                .init(title: "B", url: another.url, name: "Same")],
                               items: [item("Same", 22, 40, 100)])
precondition(pins[0] == .init(index: 1, kind: .listed), "A shortened pin cannot borrow another pin's alias")
precondition(Strip.target(uncertainPin, pages: scriptPages, items: aliasedRows) == .init(index: 1, kind: .listed))
precondition(Strip.target(uncertainPin, pages: scriptPages, items: Array(aliasedRows.suffix(2))) == nil)
precondition(dashboards == [.init(index: 1, kind: .label), .init(index: 0, kind: .label)])
precondition(duplicateAliases == [nil, nil], "One visible caption does not disambiguate two saved aliases")
precondition(reversedTarget == nil && repeatedTarget == nil, "Listed rows must be distinct and in vertical order")

// Search 1.0.28 can report a host as the public title while the folded strip
// shows the course name. A group below the pins contributes one extra AX text.
func courseRow(collapsed: Bool = false) throws -> SearchSpaces.Row {
  let group = UUID().uuidString
  let json = """
    {"tabs":[
      {"title":"Home","url":"https://example.org/","pin":"H"},
      {"title":"maven.com","url":"https://maven.com/course/home","pin":"M","listed":true},
      {"title":"One","url":"https://example.org/one","groupID":"\(group)"},
      {"title":"Two","url":"https://example.org/two","groupID":"\(group)"},
      {"title":"News","url":"https://example.org/news"}
    ],"groups":[{"id":"\(group)","name":"Reading","collapsed":\(collapsed)}]}
    """
  return try JSONDecoder().decode(SearchSpaces.Row.self, from: Data(json.utf8))
}
let course = try courseRow()
let coursePins = [item("", 0, 0, 70), item("", 0, 40, 16), item("System Design", 22, 40, 100)]
let heading = item("Reading", 0, 70, 180)
let groupMembers = [item("", 12, 100, 16), item("One", 34, 100, 100),
                    item("", 12, 130, 16), item("Two", 34, 130, 100)]
let lastRow = [item("", 0, 160, 16), item("News", 22, 160, 100)]
let groupedStrip = coursePins + [heading] + groupMembers + lastRow
let courseTarget = Strip.Target(index: 2, kind: .listed)
precondition(targets(course, items: groupedStrip)[1] == courseTarget, "A group heading is not a tab")
precondition(targets(course, items: groupedStrip)[4] == .init(index: groupedStrip.count - 1, kind: .label))
precondition(course.groupMembership(matching: Array(course.tabs.reversed())).isEmpty)
precondition(targets(course.tabs, items: groupedStrip)[1] == nil, "A standalone text control needs a saved group")
var sameCaption = course.tabs
sameCaption[1].name = heading.label
let captionConflict = SearchSpaces.Row(tabs: sameCaption, groups: course.groups)
precondition(targets(captionConflict, items: groupedStrip)[1] == courseTarget, "A group cannot claim the pin's alias")
let collapsedCourse = try courseRow(collapsed: true)
let collapsedStrip = coursePins + [heading] + lastRow
precondition(targets(collapsedCourse, items: collapsedStrip)[1] == courseTarget)
// The members of a collapsed group have no control. Name the group so the refusal can explain why.
precondition(targets(collapsedCourse, items: collapsedStrip)[2...3].allSatisfy { $0 == nil })
precondition(collapsedGroups(collapsedCourse) == [nil, nil, "Reading", "Reading", nil])
precondition(collapsedGroups(course).allSatisfy { $0 == nil }, "An open group is not the reason for a refusal")
precondition(targets(course, items: coursePins + [heading] + lastRow)[1] == nil)
precondition(targets(course, items: coursePins + [item("Unknown", 0, 70, 180)] + groupMembers + lastRow)[1] == nil)
precondition(targets(course, items: coursePins + [item("Reading", 0, 41, 180)] + groupMembers + lastRow)[1] == nil)
precondition(targets(course, items: coursePins + groupMembers + [heading] + lastRow)[1] == nil)
precondition(targets(course, items: groupedStrip + lastRow)[1] == nil)
print("ok")
