# App Hopper

Find and switch between running apps, windows, and browser tabs from Raycast on macOS.

- Search running apps, window titles, and browser tabs in one place.
- Browse an app's windows or a browser's tabs and switch to the one you need.
- Find tabs by title or available URL, including background URLs with the Firefox/Zen companion.

## Usage

1. Open **App Hopper** in Raycast.
2. Search by app name, window title, tab title, or website domain. For Search and Zen tabs, you can also search by the displayed Space name.
3. Use **↑ / ↓** to select a result, then press **Return**.

| Selected result | What Return does                                        |
| --------------- | ------------------------------------------------------- |
| App             | Activates the app, or lets you choose from its windows. |
| Browser         | Opens its window and tab list when available.           |
| Window or tab   | Switches directly to that window or tab.                |

Search results are grouped into **Applications** and **Tabs and Windows**. You can also open an app or browser first and search within its list.

Returning from a window or tab list keeps your search and selection. After a successful switch, reopening App Hopper starts at the main app list.

On first use, allow **Raycast** in **System Settings → Privacy & Security → Accessibility**, then choose **Check Again**. Allow Automation access if macOS asks.

### Sorting and Refreshing

Before typing, use the dropdown to arrange apps by **Recently Used** (default), **Name A–Z**, **Browsers & Apps**, or **By Space**. During search, it shows **Relevance**. Clearing the search restores your remembered app arrangement.

In **By Space**, apps on several macOS Spaces appear under **Multiple Spaces**. Apps without enough Space information appear under **Unknown Space**.

The app list appears first while browser tabs load in the background. Search results are ranked by relevance; equal scores sort by app name, title, then URL. Background updates use the same ranking, and selection follows the exact target when its position changes. Without a search, selecting an app keeps the current app order and Space sections stable.

Closed or replaced targets disappear automatically. If your selected target disappears, it stays marked **No longer available** until you select another result. Press **⌘R — Refresh List** to reload and reorder results. Changing your search or arrangement also rebuilds the list.

## Browser Support

| Browsers                                           | Tab integration                                              |
| -------------------------------------------------- | ------------------------------------------------------------ |
| Chrome, Edge, Brave, Vivaldi, Opera, Safari, Orion | Built in; no companion needed.                               |
| Search                                             | Built-in tab search across named Search Spaces.              |
| Firefox                                            | Built-in tab access. Optional companion for background URLs. |
| Zen                                                | Space and tab search through the visible sidebar.            |

Available tabs and URLs depend on the browser and its permissions. Without the Firefox/Zen companion, background tab URLs may be unavailable. Zen's hidden sidebar can also make its tab list unavailable.

See the [compatibility guide](docs/compatibility.md) for tested environments and known limitations.

### Search browser

Select **Search** in App Hopper and press **Return** to browse its tabs across windows.

- **Browse.** Each named Search Space has a section with its tab count. Choose **Show Tabs** on a tab to browse just its window.
- **Search.** Type a Space name, tab title, or domain. For example, use `Work inbox` to look for your inbox in the **Work** Space. Results are ranked by relevance, with the Space name beside each tab. Clear the search to see the sections again.
- **Switch.** Select a result and press **Return**. App Hopper raises its window, switches Spaces when necessary, and selects the tab. It can temporarily open a hidden sidebar or tab bar. Allow Raycast to automate Search if macOS asks. For History, Settings and blank tabs, **Select Manually in Search** brings the owning window and Space forward. Select the tab there. Ambiguous matches and empty split panes also require manual selection.

App Hopper reads public tabs in the current Space directly from Search and finds background Spaces in the running window’s saved session. Search identifies tabs by their content, so closing a tab and reopening the same title and URL between refreshes can keep the same result. The **By Space** option in App Hopper’s main list groups apps by macOS desktop.

### Firefox and Zen

In Zen, keep the sidebar and its Space buttons visible to search by Space name or tab title. Select a result to switch to its Space and tab. This works with Raycast’s Accessibility permission alone. [Zen setup and limitations](docs/zen-integration.md#cross-space-search-with-accessibility)

To search by background URL, install the optional companion in each profile you use. It requires Firefox 142 or later, or a compatible Zen version.

1. Open **App Hopper**, select Firefox or Zen, then press **⌘K** and choose **Set up Firefox Integration** or **Set up Zen Integration**.
2. Choose **Enable Firefox Integration** or **Enable Zen Integration** and confirm installation in your browser.
3. Return to App Hopper, choose **Check Connection**, then refresh the tab list.

App Hopper installs the signed companion 1.0.3. Private-window access is optional and stays off by default. For development with Zen’s sidebar hidden, the optional workspace bridge can supply Space names to companion 1.0.4. [Zen workspace bridge](docs/zen-integration.md#local-cross-workspace-bridge)

Before uninstalling App Hopper, press **⌘K** on any app in its main list and choose **Remove All Browser Integrations**. Confirm **Remove Both Integrations** to clean up Firefox and Zen. The results show which profiles need attention and whether to restart Zen. [Firefox removal guide](docs/firefox-integration.md#removal) · [Zen removal guide](docs/zen-integration.md#remove-zen-integration).

For troubleshooting, updates, and removal, see the [Firefox guide](docs/firefox-integration.md) or [Zen guide](docs/zen-integration.md).

## License

[MIT](LICENSE)
