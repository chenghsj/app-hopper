# Companion releases

Firefox and Zen share one Mozilla-signed add-on. Search uses an independent [ZIP release](#release-the-search-companion). For a Raycast extension update, follow the [Store submission steps](development.md#raycast-distribution).

| Change                                    | Distribution                      | Release settings                                             |
| ----------------------------------------- | --------------------------------- | ------------------------------------------------------------ |
| Search browser extension                  | `search-companion-v<VERSION>` ZIP | [Search feed](../assets/search-companion-integration.json)   |
| Firefox and Zen browser extension         | `companion-v<VERSION>` signed XPI | [Firefox and Zen feed](../assets/companion-integration.json) |
| Raycast command, Setup UI or Swift helper | Raycast Store review              | [Store checklist](development.md#raycast-distribution)       |

Setup reads the feed for the selected browser. Both companions can use the same version number. A release for one leaves the other feed unchanged. Run publishing workflows one at a time because both push to `main`. Wait for the first feed commit and start the next workflow from the updated branch.

## CI

Pushes to `main` and pull requests run the build, typecheck, lint, tests, and Store source checks on macOS with Node 24. CI saves the unsigned companion ZIP and reviewer source ZIP for seven days.

CI skips changes that touch only Markdown files, `assets/*.png` or `metadata/`. Run `npm run lint` and `npm run verify:store` locally for those, or start CI by hand from the Actions tab.

## Configure signing

In GitHub **Settings → Secrets and variables → Actions**, set `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET` for the Mozilla account that owns `app-hopper-firefox@chenghsj`.

## Run a release

1. Set `version` in `companion/manifest.json` to an unused version newer than the pinned release. Push to `main` and wait for CI to pass.
2. Open **Actions → Sign and release companion → Run workflow** and select `main`.
3. Choose the run mode below.

| Goal                                           | Build only   | Publish GitHub Release |
| ---------------------------------------------- | ------------ | ---------------------- |
| Check the package                              | On (default) | Ignored                |
| Sign and save the XPI as a workflow artifact   | Off          | Off                    |
| Sign, publish and update App Hopper’s download | Off          | On                     |

Signing submits the add-on and matching reviewer source to Mozilla. **A sign-only run uses that version number.** Save the returned XPI to publish the same version later.

A full release publishes the signed XPI, reviewer source ZIP and `SHA256SUMS` under `companion-v<VERSION>`. The workflow verifies the public download, then commits its URL, version and checksum to `assets/companion-integration.json` on `main`. Firefox and Zen Setup read that file when opened or refreshed. They accept newer releases in the bundled major version and use the bundled release if the feed is unavailable or incompatible. Keep companion changes backward compatible within a major version.

## Release the Search companion

1. For an update, bump `version` in `assets/search-companion/manifest.json`. Keep the native messaging protocol and permissions compatible within the major version.
2. Run `npm run package:search-companion` to check the ZIP, SHA-256 and candidate feed entry in `dist/search-companion/`. This leaves the published configuration unchanged.
3. Once the changes reach `main` and CI passes, run **Actions → Release Search companion** on `main`. The default dry run builds and tests the archive only. Disable the dry run to publish `search-companion-v<VERSION>` with the ZIP and `SHA256SUMS`.
4. The workflow downloads the public ZIP without credentials and compares the verified files to source before updating `assets/search-companion-integration.json` on `main`. Setup uses the bundled copy when the feed is missing, invalid or incompatible.
5. Verify a fresh **Prepare Search Companion** and an **Update Search Companion** from an older version. Reload in Search and check that the connected version matches. With the feed offline, verify that a new setup can use the bundled copy and that repairing an existing installation preserves a newer download.

If publication succeeds but the feed update fails, restore the matching workflow artifact under `dist/search-companion/` on the same source revision. Run `node --import tsx scripts/search-companion-release.ts verify-download` to recheck the public ZIP and regenerate the feed entry before committing it. Never replace the bytes at an existing release URL.

## First Search release and Store rollout

The first [Search 1.0.0 release](https://github.com/chenghsj/app-hopper/releases/tag/search-companion-v1.0.0) contains only the browser extension. The Raycast command, setup screen and Swift helper reach users through the Store.

The [source CI](https://github.com/chenghsj/app-hopper/actions/runs/49068218632), [dry run](https://github.com/chenghsj/app-hopper/actions/runs/49069163937) and [publish run](https://github.com/chenghsj/app-hopper/actions/runs/49069277636) used [`65444ff`](https://github.com/chenghsj/app-hopper/commit/65444ff387c02b61f8932af4e76e8ecd21f5dfe4). The [feed update](https://github.com/chenghsj/app-hopper/commit/e9adb262f27d23db917c8decc8026098a5ff7ff3) changed only the Search feed. The anonymous ZIP download matched the dry run and local package byte for byte.

| Tag                        | ZIP SHA-256                                                        |
| -------------------------- | ------------------------------------------------------------------ |
| `search-companion-v1.0.0` | `bdcf6a99a06e4e4a3d013fa15e3e143c80c4df4a883f7ea128e1624cd3423ac7` |

### 1. Prepare the source

- [x] Review the changes together with the new files. Keep the Search workflow, packaging script, tests and online feed in the source repository. Export the runtime sources, Swift helper and unpacked Search companion to the Store. Firefox and Zen also need their bundled XPI settings for offline release lookup.
- [x] Add the Search setup and update instructions to the pending changelog entry. Check the links in the [Search guide](browser-tab-switching.md#optional-search-companion).
- [x] Run the [local checks](development.md) and `npm run verify:store` in the actual checkout. Run `npm run package:search-companion` and check the ZIP against `SHA256SUMS`. Keep the Search feed empty until the public ZIP passes verification.

### 2. Publish the Search ZIP

- [x] Get the reviewed source onto `main`, wait for CI and run the [Search workflow](#release-the-search-companion) in dry-run mode. Confirm the version, two packaged files and checksum before publishing from the same revision.
- [x] Publish `search-companion-v1.0.0`. Verify the anonymous download and confirm the public feed on `main` now points to the verified ZIP. Record the tag, SHA-256 and feed commit. If the feed update fails, follow the recovery instructions above before proceeding.

### 3. Verify the distribution build

- [x] Export from the revision containing the verified feed and [build the Store copy outside the checkout](development.md#raycast-distribution). Confirm the tested Raycast command uses that copy.
- [x] Verify a fresh online install in an isolated Search profile, including the running version, public tab switching and private tab exclusion. Confirm **Check Connection** reports 1.0.0 in Raycast. Check switching across Search Spaces and macOS desktops in the regular profile. [Distribution test results](compatibility.md#search-release-and-store-candidate-2026-12-13)
- [x] Verify an existing 1.0.0 installation does not offer another update. For this first release, use a controlled older-version fixture to exercise the upgrade and reload prompt. Record this separately from an upgrade between two published versions.
- [x] Verify offline preparation and repair without a downgrade. Check that a failed download leaves the existing installation usable.
- [x] Complete the [Firefox and Zen checks](#before-submitting-a-store-update) with the existing signed XPI. A Search-only release does not require another Mozilla submission.

### 4. Submit and confirm

- [x] Submit [Raycast Store PR #35008](https://github.com/raycast/extensions/pull/35008) using the upstream template. Include the verified downloads, actual browser scenarios, simulated cases and remaining limitations.
- [ ] Once the update is available in the Store, test a clean installation and an upgrade from the previous Store version. Confirm the running command uses the Store bundle. In each case, compare the Search version offered by Setup with the version reported by **Check Connection** after reloading. Record the results in [Compatibility](compatibility.md#current-evidence).

For later compatible Search-only updates, follow [Release the Search companion](#release-the-search-companion). Changes to the Raycast command or native helper still require a Store update.

## Before submitting a Store update

1. Compare the companion source version with the published signed XPI and the official download settings. If the Store change depends on a newer companion, finish its Mozilla signing and GitHub release first.
2. Download the public XPI without credentials. Check its add-on ID, version and SHA-256 against the intended release and download settings.
3. Verify which version the Store build offers for a new Firefox or Zen setup and for a connected older companion. Record the result in the Store PR. For Store builds with dynamic lookup, compatible companion-only releases use the same install and update actions without another Store PR. Older Store builds with a fixed download require a Store update.

## Failures and recovery

- **Mozilla approval times out.** Check the existing submission in the Mozilla Developer Hub. When approved, download that submission’s signed XPI.
- **Signed but unpublished.** Publish the signed XPI at a stable HTTPS URL with its matching reviewer source ZIP and checksums. Sign-only workflow artifacts are kept for 14 days. Pin the public URL with the command below.
- **Published but the pin failed.** Use the existing release XPI and its public URL to update the pin, then commit and push the result.

```sh
npm run configure:companion-release -- --xpi /path/to/signed.xpi --url https://example.com/companion.xpi
```
