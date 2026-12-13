# Browser tab switching

Review the shared rules first, then the browser adapters and their tests.

| File                                                                 | Responsibility                                                                                                     |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `swift/app-hopper-native/Sources/browser-tab-references.swift`       | Retain AX tab objects, resolve their current position, and handle legacy rows without trusting a cached position.  |
| `swift/app-hopper-native/Sources/browser-accessibility.swift`        | Share AX attribute access and window discovery, retaining browser-specific scan limits and enhanced-UI settings.   |
| `swift/app-hopper-native/Sources/browser-helper-runtime.swift`       | Dispatch CLI/stdin commands and encode errors.                                                                     |
| `swift/app-hopper-native/Sources/browser-query-budget.swift`         | Share the URL-query deadline across processes and script fallbacks.                                                |
| `swift/app-hopper-native/Sources/window-focus.swift`                 | Restore, activate, raise and verify an identified window, retaining each caller's unhide/focused-attribute policy. |
| `src/helpers/browser-helper.ts`                                      | Own native processes, serialize requests, enforce timeouts, and reject expired session IDs.                        |
| `src/browsers/native.ts`                                             | List, decode and focus windows and tabs for Chromium, WebKit and Search.                                           |
| `src/browsers/snapshot.ts`                                           | Summarize completed browser lists and preserve matching native window state.                                       |
| `src/browsers/search-snapshot.ts`                                    | Share in-flight Search reads and combine the companion’s public tabs with native Space data.                       |
| `src/browsers/firefox-observation.ts`                                | Coordinate Firefox and Zen companion reads with AX and check focus for this scan.                                  |
| `src/browsers/firefox-reconciliation.ts`                             | Pair companion and native windows, then match Zen sidebar rows to tabs.                                            |
| `src/helpers/browser-tab-id.ts`                                      | Validate native window/tab IDs before sending focus requests.                                                      |
| `swift/app-hopper-native/Sources/{chromium,webkit,firefox}-ax.swift` | Discover browser-specific windows/tabs and perform focus actions. Each entry point calls the shared runtime.       |

## Identity and failure rules

- A retained tab ID refers to an AX object in one helper process. It does not encode a title, URL, or tab position.
- A reference must still belong to the requested window and the same application launch.
- Reference registration uses a reverse identity index keyed by window, PID, launch date, and AX object. `CFHash` selects candidates and `CFEqual` verifies identity, including hash collisions. Capacity retirement clears both lookup directions.
- Reordering or changing a tab's title does not select another object with matching content.
- Closed tabs, expired helper sessions, and missing controls fail instead of guessing a position.
- An initial cached selection can follow a new live handle only when the app, window and browser Space agree and the title and nonempty URL identify one tab in both snapshots. Losing a live handle clears the selection.
- Legacy rows without a retained reference require a unique current title.
- WebKit's Apple Event fallback additionally requires an exact window ID. It is never used after a retained AX tab fails to activate.
- WebKit reads each tab group's `AXTabs`, including Orion's separate ordinary and pinned groups. Repeated AX objects are deduplicated by identity; separate tabs with the same title remain distinct.
- Opera uses the Chromium adapter with its own native policy: deeper tab-strip traversal for its extra AX application groups, and the `OpTb` scripting class for URL queries. Other Chromium browsers retain their existing traversal budget and `CrTb` class.
- Vivaldi traverses its known internal `window.html` UI once with a deeper budget. Nested web content stays excluded. If AXPress does not select a tab, its `AXDOMIdentifier` supplies the exact scripting tab ID. Focus locates that ID in live per-window tab lists, sets the current active index, and verifies both the scripting active ID and AX selection. Scripting window IDs are independent of native window IDs and are queried by identity, not window order or title.
- Native focus activates the app before raising its target window, then verifies the foreground PID and exact focused window ID. Firefox/Zen companion focus validates the selected native window's current owner against the browser bundle path (or app name when no path is available) before raising it. Without a reconciled native window ID, it activates only a uniquely identified running browser process after the companion selects the window.
- Firefox/Zen native observations that overlap multiple companion candidates retain `possibleDuplicateOf` IDs instead of receiving guessed native identities or Space labels. Browser lists collapse these observations under **Other Detected Windows**; expanding the group keeps every native observation reachable. Summaries mark the window count as uncertain and show **Multiple windows**. Root search omits an ambiguous native summary only when a matching companion tab is already represented.
- Firefox/Zen preserve the native address-bar URL as `activeTabUrl` when tab controls are hidden. Reconciliation first resolves unique tab/URL evidence, then checks remaining title-only possibilities against unclaimed native windows. Displayed HTTP(S) addresses may omit the scheme and `www.`; explicit schemes/hosts, paths, queries and fragments remain significant. A trimmed address that fits more than one window stays unresolved. Known native URLs are identity evidence, not fabricated native tab lists.
- Companion 1.0.3 supplies the actual active-tab URL separately from its tab list. An older companion can supply active-URL evidence only when its active title identifies one tab. Duplicate titles without active identity remain title-only candidates; a matching background URL cannot promote them above other possible windows.
- Companion 1.0.3 also reports the browser's last-focused window and a focus revision. The native host supplies its verified browser parent's PID and launch time; native discovery supplies the same process identity and a focused window ID that stayed stable across its scan. Firefox scans a single window in parallel with the companion list. If content matching fails and both report focus in the same process, Firefox repeats the AX scan after the list returns. A second companion status read must confirm the same window, revision and process before focus evidence can identify a native window. This resolves two otherwise identical windows without changing focus or tab selection. Missing or changing evidence leaves the previous conservative matching behavior available. Zen can link a sidebar hostname to a full active URL only when both sources identified that window by focus during this scan.
- Chromium/WebKit/Firefox/Zen AX focus sends the known window and tab IDs directly to that browser's helper. The helper discovers and validates the live browser target without first waiting for a full snapshot of every application's windows. Companion focus also avoids repeating desktop or browser-tab discovery.
- When multiple installations of the same browser are running, App Hopper assigns results to each installation by native window ID or verified process. It hides companion windows whose installation cannot be determined.
- Concurrent refreshes for the same app name and path share native window discovery. Matching window snapshots also share the tab query. Each scan ends when it finishes or its last caller cancels. A later refresh reads live data again.
- Each browser keeps one active helper command. Focus requests run before scans that have not started, retaining FIFO order within each priority. An active scan finishes before focus; the session and its retained AX references remain alive.
- Browser window discovery bounds each window or remote-token object's first query to 150 ms. Remote-token probing has a one-second elapsed-time budget and retains windows already found when that budget expires; the engine-specific token limits still apply.
- Chromium/WebKit URL enrichment shares one two-second elapsed-time budget across browser processes, native Apple Events and AppleScript fallback. Exhaustion leaves available AX titles, references and known URLs intact. The fallback checks the same monotonic deadline before each application query and uses only the remaining whole seconds; less than one second skips that query. [Apple's timeout reference](https://developer.apple.com/library/archive/documentation/AppleScript/Conceptual/AppleScriptLangGuide/reference/ASLR_control_statements.html) describes command timeouts, so one outer timeout block cannot enforce the total budget.

## Search browser Spaces

### Optional Search companion

1. In App Hopper, highlight **Search** and choose **⌘K → Set up Search Integration**. You can also find it under **Manage Browser Integrations**.
2. Choose **Prepare Search Companion**. Setup downloads the compatible GitHub Release and verifies the ZIP before opening Finder. When no compatible release is available, Setup uses the bundled copy. If the download fails, **Use Bundled Search Companion** is also available for a fresh install.
3. Open **Search → Settings → Extensions**. Under **Load an unpacked extension**, click **Choose…**, select that folder, then click **Load Extension → Add Extension**. In the file picker, **⇧⌘G** accepts `~/Library/Application Support/raycast-app-hopper-search/companion`.
4. Return to App Hopper and choose **Check Connection**.

Opening Setup or choosing **Check Connection** checks the [Search release feed](release-automation.md#release-the-search-companion). Choose **Update Search Companion** when offered. App Hopper verifies the checksum, version, file list and permissions, then replaces the files in the same folder. Reload **App Hopper for Search** in each connected profile and check the connection again. If Search still reports the old version, Setup prompts you to reload instead of downloading the same version again.

If a download fails, the existing files stay in place. Choose **Check Connection** to try the release lookup again. After changing App Hopper builds, **Repair Search Integration** restores the local helper registration and preserves an intact newer companion when offline.

The extension requests tab information and native messaging. It excludes private tabs, strips URL credentials and has no site permissions. Search reads `app_hopper.search.json` from Chrome’s per-user NativeMessagingHosts folder. Only the ID of this unpacked folder is registered. The helper checks that its parent is Search. Each connection uses a separate local socket.

The main list and drill-down share an in-flight companion list for the same native window observation and helper session. After a Space change, any further companion selection uses fresh tab IDs from the same connection.

With one matching Search window, the drill-down can show actionable public tabs from the current Space while the native scan is still running. The full list retains aliases and Space names. App Hopper matches each ordered public URL list to a single window in both directions. It sends the original extension window ID, tab ID and expected URL over the same connection. The companion checks the tab before switching and verifies activation afterward.

If the Search window is on another macOS desktop, a video can begin playing while the window is still offscreen. App Hopper waits for the exact Search window to have focus, appear on screen and belong to an active desktop before closing Raycast. If the window is still offscreen after 650 ms, App Hopper raises that same window once more without selecting the tab again. The focus check stops after 1.5 seconds and reports a failure if the window never appears. Use **Refresh List** after a disconnect.

When a tab belongs to a different Search Space, Search first restores that Space’s last selected page. With a connected companion and a separate button for each Space, App Hopper can switch the Space in the background. The native helper verifies the destination window, profile, Space and target page. If Search restored the requested tab, App Hopper can focus the window immediately. Otherwise, it fetches fresh tab IDs from the same companion window, checks the order of the public URLs and selects the target before bringing Search forward.

When Search has a single inactive window on another macOS desktop, App Hopper temporarily hides Search to skip its offscreen Space animation. It restores visibility even if the switch fails. It skips this step for hidden, minimized or full-screen windows. A window already visible on the current desktop can still show Search’s own Space transition.

The Space menu layout requires a foreground window. Unmatched windows and installations without a companion continue to use native selection.

When multiple installations of Search are running, the app list and the tab view use the selected installation’s window IDs and process IDs. Early companion results and later refreshes follow the same rule. If the list is missing a newly opened window, return to the app list and refresh the window owners before reopening Search.

To remove Search only, select **Search** in App Hopper and choose **⌘K → Set up Search Integration → ⌘K → Remove Search Integration**. This disconnects the local bridge and removes its files for all copies of App Hopper. Firefox and Zen stay connected. Remove **App Hopper for Search** from **Search → Settings → Extensions** in each profile.

### Native discovery and fallback

When you open Search before its first live scan finishes, App Hopper can show a read-only preview from the last completed desktop snapshot. You can filter these tabs immediately. The preview uses temporary row IDs and stays out of the main search results. Switching becomes available when the live list arrives. A selected preview follows a live tab only if the window and Space match and the title and nonempty URL are unique in both lists. A failed scan, an empty result or a helper exit clears the preview.

`search-browser.swift` reads each window’s current Space, profile and public tabs through Search’s AppleScript dictionary. When Spaces are enabled, `search-spaces.swift` adds background tabs from a saved session only when it can match the session to one live window in that profile. Window frames disambiguate popup windows and saved windows. Saved entries marked as detached into small windows are excluded. The live window identifies the current Space even when the saved window still names the previous one.

If a Search tab list returns Apple event timeout `-1712` before half the helper timeout has elapsed, App Hopper queues one retry behind pending focus requests. Canceled reads, permission errors and focus actions never trigger a retry.

Refreshing a nested Search list updates parent results with the complete live list, including new and replaced tabs. When the Search helper exits, open lists remove its expired tab actions and request fresh tabs. A manual desktop refresh can share that request and a failed refresh leaves recovery running. App Hopper rejects old IDs even after a replacement starts. If that process fails before returning tabs, use **Refresh List** to try again.

If macOS denies Automation access, a single matching live companion window can still show public tabs. Otherwise, App Hopper lists the native Search windows and offers **Focus Window**. Allow Raycast to control Search in System Settings to see tabs again. With Automation enabled, a private-only window still offers **Focus Window** and uses the generic title **Search**.

Maximized windows can share the same frame, and a window on another desktop can have no reported frame. App Hopper can identify those saved windows by the complete ordered list of public addresses in their current Space. Shared pins alone cannot establish a match. The Search browser view groups the resulting tabs by Space across windows and carries each tab’s owning window into its focus action.

Search exposes positional AppleScript references. App Hopper keeps a session-scoped handle while the same window, Space, title and URL remain present across snapshots. A disappearance or helper restart expires it. Closing and reopening identical content between two observations is indistinguishable through this API. If two live windows exchange frames before Search saves their positions, App Hopper withholds parked tabs until the frames agree with the previously identified owners.

For native cross-Space selection without a matching companion, the helper raises the window, switches Spaces using Search’s controls and locates the public page again by title and URL. App Hopper keeps a folded sidebar or tab bar folded. It selects the tab through its context menu without opening **Search Tabs…** or typing a URL. It can use a unique label or saved custom name.

For an icon-only pin, the helper checks the saved order of pinned URLs against the live Space and checks the layout of the pin grid. For every listed pin, the entire accessible strip must match the expected row count and layout. A shortened caption can match a different pin’s full title. The helper accounts for group headings and collapsed groups only when the saved tab order matches the public URLs. It verifies each heading’s name and position before using the pin’s position.

The helper checks the tab’s menu for an enabled **Pin**, **Unpin** or **Pin Split View** command before invoking **Site Information** to select the tab. A pin identified by position must also have the menu commands for its specific layout. For a split pane, the helper opens the menu only when the visible tab-strip label is under the click point. It then verifies the public selection and focused window. Ambiguous matches and empty split panes require manual selection. For internal pages and blank tabs, **Select Manually in Search** opens the owning window and Space.

## Compilation

`swift/app-hopper-native/` contains one executable package using Raycast's Swift macros and build plugins. `src/helpers/swift-package.ts` imports its generated interface and resolves the Store-built executable. `runHelper` dispatches short commands and long-running browser sessions; stdout remains reserved for their existing protocols. Each browser keeps a separate session and queue, keyed by package path, engine and application. Runtime never compiles or downloads native code. See [native helpers](native-helpers.md).

## Verification

- `tests/tab-identity.test.ts` runs production list/focus functions with the production reference store. `tests/fixtures/tab-identity-*.swift` replace OS calls and contain the scenarios.
- `tests/browser-correctness.test.ts` covers legacy rows and WebKit's Apple Event fallback.
- `tests/browser-helper.test.ts` covers stdin request ordering and helper lifetime.
- `tests/native-package.test.ts` covers shared Swift executable discovery, retries and RPC argument encoding.
- `tests/native-artifact.test.ts` exercises the actual generated executable with compiler commands disabled.
- `tests/firefox-bridge.test.ts` runs the real package through installed text launchers and the companion messaging protocol.
- `tests/native-browser.test.ts` exercises Chromium and WebKit through the browser client, including WebKit dialogs and focus failures.
- `tests/browser-window-focus-identity.test.ts` and `tests/firefox-reconciliation.test.ts` cover per-profile focus changes, window pairing and Zen sidebar matches.
- `tests/search-bridge.test.ts` covers shared reads, cancellation, helper replacement and fresh tab IDs after a Space change.
- `tests/search-browser.test.ts` covers saved Space ownership, window and tab targeting, Space sections in both tab views, and ranked results after typing.
- `tests/opera.test.ts` covers Opera discovery, browser navigation, background-URL search, and exact tab focus through the Chromium adapter, keeping other browsers out of Opera's native window scope.
- `tests/opera-native.test.ts` runs production list/focus handlers against Opera's deep AX hierarchy, including same-title tab reordering, and checks the browser-specific scripting class used by URL enrichment.
- `tests/webkit-tab-groups.test.ts` runs production tab discovery with separate ordinary/pinned groups, overlapping references, and single-group controls in both list and focus modes.
- `tests/native-browser-window-focus.test.ts` compiles the complete shared focus module against a fake OS, including its real asynchronous verifier. It covers activation restoring the previous key window, delayed foreground updates, caller policies, and failed focus. `tests/tab-identity.test.ts` verifies that each production entry point supplies its existing focus policy.
- `tests/vivaldi-native.test.ts` covers the internal UI boundary, retained references after reorder, and the scripting fallback for a no-op AXPress. Production Apple Event specifiers are checked with reordered windows/tabs, unavailable IDs, closed or ambiguous targets, and selection changing during activation.

Run `npm test`, `npm run build`, and `npm run lint`. Compile each browser entry point with all shared Swift files when checking native changes. Manual Raycast checks remain separate from automated checks.
