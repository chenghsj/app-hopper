# Zen integration

## Cross-Space search with Accessibility

Keep Zen’s sidebar and its Space buttons visible. In App Hopper, type a Space name or a tab title, then press **Return** to switch to that tab. Raycast’s Accessibility permission is enough for this.

In Compact Mode, press **⌥⌘S** in Zen to show the sidebar without turning off Compact Mode. Return to App Hopper and press **⌘R**. Press **⌥⌘S** again in Zen to hide the sidebar.

## Setup

The optional companion adds URL search for background tabs in the current Space. When the sidebar is hidden, the companion alone can miss other Spaces. To search those Spaces with the sidebar hidden, see the [local cross-workspace bridge](#local-cross-workspace-bridge).

1. Select Zen in App Hopper. Press **⌘K → Set up Zen Integration → Enable Zen Integration**.
2. Confirm installation in Zen. Repeat in each profile you use. Private-window access is optional.
3. Return to Raycast, choose **Check Connection**, and refresh the tab list with **⌘R**.

When **Update Zen Companion** appears, choose it and confirm the update in Zen. Firefox and Zen share the same signed add-on, but each browser needs its own installation. If the connection fails, choose **Repair Local Helper**, click the companion’s toolbar button or restart Zen, then check the connection again.

## Remove Zen integration

Open the Zen profiles you use. Select Zen in App Hopper and choose **⌘K → Set up Zen Integration**. Press **⌘K** again and choose what to remove.

- **Remove Workspace Bridge** keeps the companion and local helper installed.
- **Remove Zen Integration** removes the bridge, local helper and cached installers, and asks connected Zen companions to uninstall. Firefox and Search stay unchanged.

**Remove All Browser Integrations** also removes the Firefox helper and Search’s local files. To keep Search, remove Zen and [Firefox](firefox-integration.md#removal) separately. [Remove all three integrations](../README.md#removing-integrations)

Follow the cleanup report. Remove companion 1.0.3 and copies in disconnected profiles through each profile’s `about:addons`. After removing a temporary add-on, check for a restored copy. Restart Zen if App Hopper removed a workspace bridge.

## Local cross-workspace bridge

The optional bridge lets the companion search other Spaces with the sidebar hidden. App Hopper includes the bridge. You can install, update and remove it in Raycast without a source checkout, Node.js or Terminal.

Installing the bridge writes two files inside `Zen.app` and **disables the AutoConfig sandbox** so its startup script can run with browser privileges. This affects all profiles using that copy of Zen. If you prefer to keep the sandbox enabled, [show the sidebar](#cross-space-search-with-accessibility).

1. [Connect the companion](#setup). Companion **1.0.3** can list and switch to tabs in other Spaces. For Space names, use **1.0.4** or later. If prompted, choose **Update Zen Companion** and confirm in Zen.
2. Select Zen in App Hopper and press **⌘K → Set up Zen Integration**. Choose **Install Workspace Bridge** or **Update Workspace Bridge** from **⌘K**. Check the Zen path and confirm.
3. Quit Zen completely and reopen it. In **Set up Zen Integration**, press **⌘R**. **Connected** describes the companion. **Installed** means the bridge files match the bundled version. To test the bridge, hide the sidebar and search for a tab in another Space.

Zen updates can remove the files. Check this screen to reinstall or repair the bridge. App Hopper stops if it detects another AutoConfig setup or files it does not own. Installation requires write access to the selected copy of Zen.

To keep the companion and local helper, choose **⌘K → Remove Workspace Bridge** in **Set up Zen Integration**, then restart Zen. This removes only `defaults/pref/app-hopper-zen.js` and `app-hopper-zen.cfg` under `Zen.app/Contents/Resources/`.

### Developer commands

From a source checkout with dependencies installed, the following commands target `/Applications/Zen.app`.

| Action                | Command                                                     |
| --------------------- | ----------------------------------------------------------- |
| Install or update     | `node --import tsx scripts/zen-workspace-bridge.ts install` |
| Check installed files | `node --import tsx scripts/zen-workspace-bridge.ts status`  |
| Remove                | `node --import tsx scripts/zen-workspace-bridge.ts remove`  |

Restart Zen after installing, updating or removing the bridge.

If you previously installed **App Hopper Zen Companion** (`app-hopper-zen@chenghsj`), remove it, repair the helper, and install the shared companion. Update the bridge if you use it. [Compatibility checks](compatibility.md#current-evidence)
