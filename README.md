# App Hopper

Find and switch between running apps, windows, and browser tabs from Raycast on macOS.

## Usage

1. Open **App Hopper** in Raycast. On first use, allow **Raycast** in **System Settings → Privacy & Security → Accessibility**, then choose **Check Again**.
2. Type an app name, window title, tab title, or domain. You can also select a browser to browse its open tabs.
3. Use **↑ / ↓** to select a result and press **Return** to open it. App Hopper refreshes when you reopen Raycast. Press **⌘R** to refresh manually.

Use the dropdown to sort apps by recent use, name, browser type, or macOS Space. Typing a query ranks results by relevance.

Select an application row and press **⌘K** to see these actions.

| Action                 | Shortcut |
| ---------------------- | -------- |
| Hide Application       | ⌘H       |
| Quit Application       | ⌃⇧Q      |
| Force Quit Application | ⌃⌥⇧Q     |

App Hopper asks for confirmation before force quitting or quitting multiple instances at once. Force quitting can discard unsaved changes.

## Browser support

| Browser                                            | What you can search                                                                                                         |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Chrome, Edge, Brave, Vivaldi, Opera, Safari, Orion | Tabs by title and available URL.                                                                                            |
| Search                                             | Tabs across browser Spaces. Try `Work inbox` to find an inbox tab in the Work Space.                                        |
| Firefox                                            | Tabs by title. Add the optional companion to search background URLs.                                                        |
| Zen                                                | Space names and tab titles when the sidebar and its Space buttons are visible. The optional companion adds background URLs. |

For faster switching in Search, select **Search** in App Hopper and choose **⌘K → Set up Search Integration → Prepare Search Companion**. In **Search → Settings → Extensions**, choose the **companion** folder under **Load an unpacked extension**. Confirm **Add Extension**, then choose **Check Connection** in Raycast. [Search guide](docs/browser-tab-switching.md#search-browser-spaces)

To update, choose **Update Search Companion** when offered, reload the extension in Search, then choose **Check Connection**. App Hopper includes a copy for offline setup.

The optional companion switches public tabs by ID. With one button per Search Space, App Hopper can switch Spaces and select your tab before bringing the window forward. When **Select Manually in Search** appears for an internal page or blank tab, App Hopper opens the owning window and Space.

For background URLs, select Firefox or Zen, press **⌘K**, and choose its setup action. Choose **Enable Firefox Integration** or **Enable Zen Integration**, confirm in the browser, then choose **Check Connection** in Raycast. [Firefox guide](docs/firefox-integration.md) · [Zen guide](docs/zen-integration.md)

To search other Zen Spaces with the sidebar hidden, connect the companion, then choose **Install Workspace Bridge** in **Set up Zen Integration** and restart Zen. This optional [bridge](docs/zen-integration.md#local-cross-workspace-bridge) writes two files inside `Zen.app` and **disables the AutoConfig sandbox** for all profiles using that copy of Zen. To keep the sandbox enabled, show the sidebar and its Space buttons.

To manage Firefox, Zen, and Search, press **⌘K → Manage Browser Integrations** in the main list. Before uninstalling App Hopper, open the profiles you use, then choose **⌘K → Remove All Browser Integrations** on that page. This affects all copies of App Hopper sharing these integrations.

[Compatibility](docs/compatibility.md) · [Development](docs/development.md) · [MIT license](LICENSE)
