import Foundation

typealias Picker = SearchTabPicker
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
let address = Picker.displayAddress("https://www.example.org/issue/2?view=all")
let untitled = SearchSpaces.Tab(id: "target", title: "", url: "https://www.example.org/issue/2?view=all",
                                workspace: nil, pageTitle: "", ambiguous: false)
precondition(Picker.matchesCaption(address, tab: untitled))
precondition(!Picker.matchesCaption("Another page", tab: untitled))
let titled = SearchSpaces.Tab(id: "target", title: "Ticket", url: untitled.url, workspace: nil,
                              pageTitle: "Ticket", ambiguous: false)
precondition(!Picker.matchesCaption(address, tab: titled))
precondition(address == "example.org/issue/2")
let queries = Picker.queries(for: address)
precondition(queries.first == address)
precondition(queries.contains { $0.hasSuffix("/2") && $0 != address })
precondition(Picker.queries(for: "a") == ["a"])

let query = queries[1]
let custom = ["E", "My renamed tab", address]
let fallback = ["E", "Open in a new tab", query]
let repeated = ["E", "Open in a new tab", address]
precondition(Picker.choice(rows: [repeated, repeated], address: address, query: address) == nil)
precondition(Picker.choice(rows: [["E", address, address], fallback], address: address, query: query)?.caption == address)
precondition(Picker.choice(rows: [custom, fallback], address: address, query: query) == .init(caption: "My renamed tab", fromBlank: false))
precondition(Picker.choice(rows: [custom, ["Open in this tab", query]], address: address, query: query) == .init(caption: "My renamed tab", fromBlank: true))
// A private tab may have the exact same caption. Both are included in the native switcher.
precondition(Picker.choice(rows: [custom, custom, fallback], address: address, query: query) == nil)
precondition(Picker.choice(rows: [fallback], address: address, query: query) == nil)
precondition(Picker.choice(rows: [custom, ["Open in a new tab", "previous query"]], address: address, query: query) == nil)
precondition(Picker.choice(rows: [["Ticket 1", "example.org/issue/1"], fallback], address: address, query: query) == nil)
let unrelated = ["Another ticket", "example.org/issue/20"]
precondition(Picker.choice(rows: [custom, unrelated, fallback], address: address, query: query) == .init(caption: "My renamed tab", fromBlank: false))
precondition(Picker.choice(rows: [unrelated, custom, fallback], address: address, query: query)?.caption == "My renamed tab")
precondition(Picker.choice(rows: [custom, unrelated, unrelated, fallback], address: address, query: query) == nil)
precondition(Picker.choice(rows: [custom + custom, fallback], address: address, query: query) == nil)
let otherAtAddress = ["Other ticket", address]
let ticketRow = ["Ticket", address]
let titleFallback = ["ticket", "Search in a new tab"]
precondition(Picker.choice(rows: [otherAtAddress, ticketRow, titleFallback], address: address, query: "ticket", tab: titled)?.caption == "Ticket")
precondition(Picker.choice(rows: [ticketRow, ticketRow, titleFallback], address: address, query: "ticket", tab: titled) == nil)
// A failed public navigation can leave just one private candidate at the committed URL.
let privateMenu = [("Pin", false), ("Site Information…", true)]
precondition(Picker.publicSelectionIndex(in: privateMenu) == nil)
precondition(Picker.publicSelectionIndex(in: [("Site Information…", true)]) == nil)
precondition(Picker.publicSelectionIndex(in: [("Pin", true), ("Site Information…", true)]) == 1)
precondition(Picker.publicSelectionIndex(in: [("Site Information…", true), ("Unpin", true)]) == 0)
precondition(Picker.publicSelectionIndex(in: [("Pin Split View", true), ("Site Information…", true)]) == 1)
precondition(Picker.publicSelectionIndex(in: [("Pin Split View", false), ("Site Information…", true)]) == nil)
precondition(Picker.isAddressEditorValue("127.0.0.1:1234/page", for: "http://127.0.0.1:1234/page"))
precondition(!Picker.isAddressEditorValue("page", for: "http://example.org/page"))
print("ok")
