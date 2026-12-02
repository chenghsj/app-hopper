# Native helpers

App Hopper uses Raycast's [extensions-swift-tools](https://github.com/raycast/extensions-swift-tools). The executable package is `swift/app-hopper-native/`; `ray build` and `ray develop` compile it and include the result automatically. The repository and Store submission contain Swift source and `Package.resolved`, with no committed native executables or runtime compilation. Store users need no developer tools.

## Build and verify

Developers need Xcode 16.3 or later and Node.js 24:

```sh
npm ci
npm run build
npm run verify:native
npm test
```

Raycast generates `assets/compiled_raycast_swift/app-hopper-native` and its TypeScript interface. Generated binaries, Xcode data and Swift package caches are ignored by Git. `verify:native` runs the generated entry point and prints the helper’s architectures. `verify:store` reports untracked Store files, validates the listing and checks tracked assets for executables. To build the exact source package independently, follow the [distribution guide](development.md#raycast-distribution).

## Entry points and lifecycle

`helper-entry.swift` exposes `helperExecutablePath` and `runHelper` through `@raycast`. The TypeScript Swift import activates Raycast's build integration; workers invoke the generated entry point with JSON-encoded arguments. Each native operation runs on the main actor so AppKit activation updates can be delivered through the run loop.

- `runtime-status` reads Accessibility permission without requesting it.
- `MacOSWindowsHelper` discovers apps/windows and focuses exact native identities.
- Its `list` command accepts an optional application owner name and bundle path. Scoped calls filter owners before AX discovery; omitting the filter retains the complete native snapshot and its minimized/hidden-window handling.
- `ChromiumHelper`, `WebKitHelper`, and `FirefoxHelper` keep their engine-specific traversal and focus policies. Each browser owns a separate process and serialized JSON-line queue. Focus runs ahead of scans that have not started, without interrupting the active command or restarting the process. Retained AX tab references live for that process; closing stdin terminates it. A slow browser cannot expire another browser's targets.
- `FirefoxBridge` keeps the existing length-prefixed native messaging and per-session Unix socket protocols. Firefox or Zen owns the process. Installation writes a small, shell-escaped text launcher pointing to Raycast's generated executable. It neither copies a binary nor invokes a compiler. Moving the extension or changing its installed path requires **Repair Local Helper**.
- `SearchBrowserHelper` handles `search-browser` list and focus requests. With Spaces enabled, it reads Search’s saved profile, window, Space and session JSON files under `~/Library/Application Support/Search/` to find tabs outside the current Space. It reads the live selection through AppleScript and switches tabs through Accessibility. See [Search browser Spaces](browser-tab-switching.md#search-browser-spaces).
- `ZenSpaceAccessibility` reads Space buttons and tabs in Zen’s visible sidebar. The Firefox helper calls it for Zen to list tabs and switch to a tab in another Space. [Zen sidebar discovery](zen-integration.md#cross-space-search-with-accessibility)

Cancelling window discovery terminates its one-shot helper or AppleScript subprocess. Browser sessions retain their process and tab references: cancelled queued scans are removed, while an already active response is consumed before the next command starts. Companion cancellation closes only that request's socket, leaving the browser-owned native messaging host running.

Shared discovery, tab-reference storage and exact-window focus remain canonical Swift sources in the same package. Firefox/Zen retain the shared signed companion identity and framed messaging protocol; `assets/companion-integration.json` pins the companion release.

Browsing-history databases stay outside tab discovery. Tab data travels through local IPC. Raycast’s local cache retains the latest search snapshot. Downloaded-install acceptance, Intel hardware, permissions and browser workflows remain separate checks in the [compatibility guide](compatibility.md).
