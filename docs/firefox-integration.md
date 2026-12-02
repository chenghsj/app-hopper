# Firefox integration

App Hopper can find Firefox tabs by title using macOS Accessibility. To search background tabs by URL, install the optional companion in each Firefox profile you use. It requires Firefox 142 or later.

## User setup

1. Select Firefox in App Hopper. Press **⌘K → Set up Firefox Integration → Enable Firefox Integration**.
2. Confirm the add-on installation in Firefox. Private-window access is optional and off by default.
3. Return to Raycast, choose **Check Connection**, then refresh the tab list with **⌘R**.

Setup checks the official release settings for the latest compatible companion. App Hopper verifies the download’s checksum, add-on ID, and version. Firefox verifies Mozilla’s signature. Tab data travels over a local connection. Raycast saves the last completed search, including titles and URLs, on your Mac. [Signed companion releases](https://github.com/chenghsj/app-hopper/releases)

## Updates and repair

- **Update Firefox Companion** appears when App Hopper offers a newer version. Confirm the update in Firefox.
- If the helper stops connecting or you move App Hopper, choose **Repair Local Helper**. Click the companion’s toolbar button or restart Firefox, then choose **Check Connection**.

<details>
<summary>Local files used by Firefox</summary>

Under `~/Library/Application Support/`, Firefox reads `Mozilla/NativeMessagingHosts/app_hopper.firefox.json`. App Hopper keeps the launcher and session sockets in `raycast-app-hopper-firefox/` and the verified XPI in its `companion/` subfolder.

</details>

## Removal

For Firefox alone, choose **Set up Firefox Integration → Remove Local Integration**. Then choose **Manage Firefox Companion** and remove the add-on in each profile.

To clean up Firefox and Zen together, open the profiles you use. In App Hopper’s main list, press **⌘K → Remove All Browser Integrations → Remove Both Integrations**. Open `about:addons` to remove companion 1.0.3, copies in disconnected profiles, or an installed copy restored after removing a temporary add-on.

## Release preparation

Firefox and Zen share one signed XPI. For signing, publishing, and recovery, see the [companion release guide](release-automation.md#run-a-release).
