# Native helpers

Raycast builds the Swift package in `swift/app-hopper-native/`. Store installs include the executable. Development requires Node.js 24 and Xcode 16.3 or later.

## Build and verify

```sh
npm ci
npm run build
npm run verify:native
npm test
```

`verify:native` runs the generated executable in `assets/compiled_raycast_swift/` and prints its architectures. Commit the Swift sources and `Package.resolved`. [Store build checks](development.md#raycast-distribution)

## Entry points and lifecycle

`helper-entry.swift` exposes `helperExecutablePath` and `runHelper` to TypeScript. Keep the TypeScript adapter and Swift entry point in sync when changing command arguments or output.

| Helper                                            | Responsibility                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `runtime-status`                                  | Check whether Raycast has Accessibility permission.                                      |
| `MacOSWindowsHelper`                              | Find and focus windows. An optional app name and bundle path limit discovery to one app. |
| `ChromiumHelper`, `WebKitHelper`, `FirefoxHelper` | List and select tabs through each browser’s Accessibility controls.                      |
| `macos-session`                                   | Answer desktop scans and Accessibility batches from one process that stays connected.    |
| `macos-application`                               | Validate running instances before hiding or quitting them.                               |
| `macos-visibility`                                | Notify mounted views when the Raycast panel reopens.                                     |
| `SearchBrowserHelper`                             | Match live Search windows to saved Spaces and activate the selected tab.                 |
| `ZenSpaceAccessibility`                           | Read Space names from Zen’s sidebar and switch to the selected tab.                      |
| `FirefoxBridge`                                   | Serve Firefox, Zen and Search companion sessions over separate local sockets.             |

The `macos-visibility` observer is shared by mounted views. If it stops unexpectedly, App Hopper retries after 250 ms, 1 second and 4 seconds. A new panel event resets the retry count. Closing the last view cancels pending retries.

The desktop session answers `desktop` and `ax-windows` requests as JSON lines, one at a time. A new process spends about 20 ms reaching each app through Accessibility, so the session stays running while the command is loaded and later scans reuse its connections. It answers from the main queue, which keeps its list of running apps current between requests. The helper cannot abandon a scan it has started, so cancelling a request that is running ends the process, as it did when each scan had its own, and the next request starts a new one. A request cancelled while it waits is never sent. A timeout, an unexpected reply or an exit ends the session, and the next scan starts a new one. The process answers the requests it has already read and exits when its input closes, so piping one request to it from a shell runs a single scan.

Native browser sessions use one process per browser and exchange JSON lines. Tab references expire when the process ends. Firefox, Zen and Search start native messaging hosts through per-user launchers and exchange length-prefixed messages. [Tab identity and focus rules](browser-tab-switching.md)

Each browser shares one host registration across App Hopper builds. The following paths are relative to `~/Library/Application Support/`.

| Browser | Native host registration                                    | Local files and sockets       |
| ------- | ----------------------------------------------------------- | ----------------------------- |
| Firefox | `Mozilla/NativeMessagingHosts/app_hopper.firefox.json`      | `raycast-app-hopper-firefox/` |
| Zen     | `Mozilla/NativeMessagingHosts/app_hopper.zen.json`          | `raycast-app-hopper-zen/`     |
| Search  | `Google/Chrome/NativeMessagingHosts/app_hopper.search.json` | `raycast-app-hopper-search/`  |

Firefox and Zen use `firefox-bridge`. Setup checks the registration, exact launcher contents and executable. It also accepts a helper from another App Hopper installation in the same Raycast extensions directory after verifying its package name, author and location. Updating the companion preserves a valid registration. If you remove the build that provided the helper, choose **Repair Local Helper** in the remaining build.

Search uses `search-bridge`. Its registration allows the extension ID derived from the unpacked folder’s canonical path. The helper checks the parent Search process. Setup checks file hashes in `installed.json` before replacing or removing files. Choose **Repair Search Integration** to point the launcher at the current build. [Search setup](browser-tab-switching.md#optional-search-companion)
