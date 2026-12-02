# Zen integration

## Cross-Space search with Accessibility

Keep Zen’s sidebar and its Space buttons visible. In App Hopper, type a Space name or a tab title, then press **Return** to switch to that tab. Raycast’s Accessibility permission is enough for this.

## Setup

Install the optional companion to search background URLs, including when Compact Mode hides the sidebar.

1. Select Zen in App Hopper. Press **⌘K → Set up Zen Integration → Enable Zen Integration**.
2. Confirm installation in Zen. Repeat in each profile you use. Private-window access is optional.
3. Return to Raycast, choose **Check Connection**, and refresh the tab list with **⌘R**.

If the connection fails, choose **Repair Local Helper**, click the companion’s toolbar button or restart Zen, then check the connection again.

## Remove Zen integration

Open the profiles you use first. For Zen alone, choose **Set up Zen Integration → Remove Zen Integration Completely**. To remove both browser integrations, press **⌘K → Remove All Browser Integrations** on an app in the main list.

Follow the cleanup report. Remove companion 1.0.3 and copies in disconnected profiles through each profile’s `about:addons`. After removing a temporary add-on, check for a restored copy. Restart Zen if App Hopper removed a workspace bridge.

## Local cross-workspace bridge

The optional bridge exposes tabs from other Spaces to the companion when the sidebar is hidden. Companion **1.0.3** can list and switch to those tabs. From **1.0.4**, the signed companion can also read their Space names with the updated bridge.

The bridge adds two AutoConfig files inside `Zen.app` and disables the AutoConfig sandbox for its startup script. Zen updates may remove these files. From the source checkout, choose the command you need.

| Action                | Command                                                     |
| --------------------- | ----------------------------------------------------------- |
| Install or update     | `node --import tsx scripts/zen-workspace-bridge.ts install` |
| Check installed files | `node --import tsx scripts/zen-workspace-bridge.ts status`  |
| Remove                | `node --import tsx scripts/zen-workspace-bridge.ts remove`  |

Restart Zen after installing or removing the bridge. To upgrade a connected older companion, choose **Update Zen Companion** in Setup and confirm in Zen.

If you previously installed **App Hopper Zen Companion** (`app-hopper-zen@chenghsj`), remove it, repair the helper, and install the shared companion. Update the bridge if you use it. [Compatibility checks](compatibility.md#current-evidence)
