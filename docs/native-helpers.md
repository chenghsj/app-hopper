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
| `macos-application`                               | Validate running instances before hiding or quitting them.                               |
| `macos-visibility`                                | Notify mounted views when the Raycast panel reopens.                                     |
| `SearchBrowserHelper`                             | Match live Search windows to saved Spaces and activate the selected tab.                 |
| `ZenSpaceAccessibility`                           | Read Space names from Zen’s sidebar and switch to the selected tab.                      |
| `FirefoxBridge`                                   | Connect a Firefox or Zen companion session to App Hopper through a local socket.         |

The `macos-visibility` observer is shared by mounted views. If it stops unexpectedly, App Hopper retries after 250 ms, 1 second and 4 seconds. A new panel event resets the retry count. Closing the last view cancels pending retries.

Native browser sessions use one process per browser and exchange JSON lines. Tab references expire when the process ends. Firefox and Zen start a native messaging host through a per-user launcher and exchange length-prefixed messages. [Tab identity and focus rules](browser-tab-switching.md)

Each browser shares one host registration across App Hopper builds. Setup checks the registration, exact launcher contents and executable. It also accepts a helper from another App Hopper installation in the same Raycast extensions directory after verifying its package name, author and location. Updating the companion preserves a valid registration. If you remove the build that provided the helper, choose **Repair Local Helper** in the remaining build.
