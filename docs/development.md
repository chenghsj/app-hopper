# Development

## Install from source

Use macOS with Raycast, Node.js 24 and Xcode 16.3 or later.

```sh
git clone https://github.com/chenghsj/app-hopper.git
cd app-hopper
npm ci
npm run dev
```

Open **App Hopper** in Raycast and grant Accessibility access when prompted. [Usage](../README.md#usage)

## Local checks

```sh
npm run build
npm run typecheck
npm run lint
npm test
npm run verify:native
```

For native changes, also try the affected window or tab in Raycast. Use `npm run preview:loading` to inspect the loading screen.

## Where to make changes

| Area                                       | Files                                                                                     |
| ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Main command, results and navigation       | `src/app-hopper.tsx`, `src/use-application-search.ts`, `src/browser-windows.tsx`          |
| Selection and search ranking               | `src/application-selection.ts`, `src/search-results.ts`                                   |
| Window discovery, caching and focus        | `src/window-data.ts`, `src/window-focus.ts`                                               |
| Browser discovery and tab matching         | `src/browsers/` and the matching Swift helper                                             |
| Native helper                              | `swift/app-hopper-native/Sources/`                                                        |
| Firefox/Zen setup guidance and actions     | `src/firefox-setup.ts`, `src/firefox-integration.tsx`                                     |
| Firefox/Zen companion and workspace bridge | `companion/`                                                                              |
| Search setup and registration              | `src/search-setup.ts`, `src/search-integration.tsx`, `src/browsers/search-integration.ts` |
| Search companion and release packaging     | `assets/search-companion/`, `scripts/search-companion-release.ts`                         |
| Shared release checks and downloads        | `src/browsers/companion-release.ts`, `src/browsers/companion-download.ts`                 |
| Regression tests                           | `tests/`                                                                                  |

The main list shows cached results while fresh windows and tabs load. Only completed snapshots go into the cache. Both the main list and its tests use a combined desktop snapshot, batched fallback AX queries and full browser lists. Tests supply replies through `tests/desktop-queries.ts`.

Browser scans share work for the same snapshot. A focus request can move ahead of queued scans after the active request finishes. [Browser tab switching](browser-tab-switching.md) · [Native helpers](native-helpers.md)

## Browser companion

For Search, `npm run package:search-companion` packages and verifies the unpacked extension in `assets/search-companion/`. [Search releases](release-automation.md#release-the-search-companion)

Run `npm run build:companion` to produce the shared add-on in `dist/companion/extension/`. For release, run `npm run package:companion-source` and `npm run lint:companion`. [Companion releases](release-automation.md)

For Zen Console probes, run `npm run build:privileged` and use the JavaScript in `dist/privileged/`. With Zen installed and its local helper prepared, `npm run verify:zen-workspaces` tests switching between Spaces in a disposable profile.

After changing `companion/zen-workspace-bridge/bridge.ts`, run `node --import tsx scripts/zen-workspace-bridge.ts bundle` to regenerate `assets/app-hopper-zen.cfg`. Review the generated script and copy the printed SHA-256 into `bundledHash` in `src/browsers/zen-workspace-files.ts`. Run `npm test` to check that the source, asset and checksum agree. Include the asset in the Store export.

## Raycast distribution

For the first Store build with Search companion downloads, follow the [Search rollout checklist](release-automation.md#first-search-release-and-store-rollout) to coordinate the GitHub Release and Store submission.

1. Run the local checks above. For Firefox or Zen integration changes, complete the [companion release and Setup checks](release-automation.md#before-submitting-a-store-update). Add new source files, listing assets and screenshots to Git. Commit Swift sources and `Package.resolved`.
2. Run `npm run prepare:store` to export the tracked files to `dist/store/`. If it lists untracked files, add the ones that belong in the release and ignore any local-only files.
3. Copy `dist/store/` outside the checkout. In that copy, run `npm ci`, `npm run build -- -e dist`, and `npm run typecheck`. Open App Hopper in Raycast and try the changed workflow in that distribution build. [Raycast Store guidelines](https://developers.raycast.com/basics/prepare-an-extension-for-store)
4. Commit the update and push the linked guides to `main`. From the repository root, run `npm run publish` to open the Raycast Store review PR. After approval, check a clean installation from the Store.
