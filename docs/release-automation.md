# Companion releases

Firefox and Zen share one Mozilla-signed add-on. For a Raycast extension update, follow the [Store submission steps](development.md#raycast-distribution).

## CI

Pushes to `main` and pull requests run the build, typecheck, lint, tests, and Store source checks on macOS with Node 24. CI saves the unsigned companion ZIP and reviewer source ZIP for seven days.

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
