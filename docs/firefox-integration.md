# Firefox integration

App Hopper can find Firefox tabs by title using macOS Accessibility. To search background tabs by URL, install the optional companion in each Firefox profile you use. It requires Firefox 142 or later.

## User setup

1. Select Firefox in App Hopper. Press **⌘K → Set up Firefox Integration → Enable Firefox Integration**.
2. Confirm the add-on installation in Firefox. Private-window access is optional and off by default.
3. Return to Raycast, choose **Check Connection**, then refresh the tab list with **⌘R**.

Setup checks the official release settings for the latest compatible companion. App Hopper verifies the download’s checksum, add-on ID, and version. Firefox verifies Mozilla’s signature. Tab data travels over a local connection. Raycast saves the last completed search, including titles and URLs, on your Mac. [Signed companion releases](https://github.com/chenghsj/app-hopper/releases)

## Updates and repair

- **Update Firefox Companion** appears when App Hopper offers a newer version. Confirm the update in Firefox.
- If the helper stops connecting or Setup reports a missing or damaged helper, choose **Repair Local Helper**. Click the companion’s toolbar button or restart Firefox, then choose **Check Connection**.
- The Store and development builds can share a working helper. Updating the companion keeps the existing helper registration.

<details>
<summary>Local files used by Firefox</summary>

Under `~/Library/Application Support/`, Firefox reads `Mozilla/NativeMessagingHosts/app_hopper.firefox.json`. App Hopper keeps the launcher and session sockets in `raycast-app-hopper-firefox/` and the verified XPI in its `companion/` subfolder.

</details>

## Removal

Open the Firefox profiles you use. Select Firefox in App Hopper and choose **⌘K → Set up Firefox Integration → ⌘K → Remove Firefox Integration**. This removes the Firefox helper and cached installers and asks connected companions to uninstall. Zen stays unchanged.

To remove both integrations, open your Zen profiles too. From the main list, choose **⌘K → Manage Browser Integrations**, then **⌘K → Remove All Browser Integrations → Remove Both Integrations**. This also removes the Zen Workspace Bridge. Removing a shared helper affects all copies of App Hopper using it.

Follow the cleanup report. Choose **Manage Firefox Companion** to open `about:addons`. Remove companion 1.0.3, copies in disconnected profiles, or an installed copy restored after removing a temporary add-on.

## Release preparation

Firefox and Zen share one signed XPI. For signing, publishing, and recovery, see the [companion release guide](release-automation.md#run-a-release).
