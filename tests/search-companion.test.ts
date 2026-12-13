import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { searchReleaseLocation, type SearchCompanionRelease } from "../src/browsers/companion-release";
import {
  bundledSearchCompanion,
  downloadSearchCompanion,
  getSearchCompanionRelease,
} from "../src/browsers/search-companion";
import { searchSetup, type SearchSetupStatus } from "../src/search-setup";
import createLoader from "./load-ts.ts";
import { renderer, findAll } from "./render-ui.ts";

async function temporary(t: test.TestContext) {
  const home = await mkdtemp(path.join(tmpdir(), "ah-search-release-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

async function fixture(t: test.TestContext, version = "1.0.4", changes = {}, extra = false) {
  const cwd = await temporary(t);
  const source = await bundledSearchCompanion("assets");
  const manifest = JSON.stringify({ ...JSON.parse(source.files["manifest.json"]), version, ...changes });
  await writeFile(path.join(cwd, "manifest.json"), manifest);
  await writeFile(path.join(cwd, "background.js"), "// verified test companion");
  const files = ["manifest.json", "background.js"];
  if (extra) {
    await writeFile(path.join(cwd, "extra.txt"), "unexpected");
    files.push("extra.txt");
  }
  const bytes = execFileSync("/usr/bin/zip", ["-q", "-", ...files], { cwd });
  const release = {
    version,
    zipUrl: searchReleaseLocation(version).zipUrl,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  return { release, bytes };
}

test("Search accepts official compatible releases including the bundled version, and falls back offline", async (t) => {
  const { release } = await fixture(t);
  const check = (companion: unknown) =>
    getSearchCompanionRelease("1.0.3", async (url, options) => {
      assert.equal(
        url,
        "https://raw.githubusercontent.com/chenghsj/app-hopper/main/assets/search-companion-integration.json",
      );
      assert.equal(options?.redirect, "error");
      return Response.json({ companion });
    });
  const candidate = (version: string) => ({ ...release, version, zipUrl: searchReleaseLocation(version).zipUrl });
  assert.deepEqual(await check(release), release);
  assert.deepEqual(await check(candidate("1.0.3")), candidate("1.0.3"));
  for (const value of [
    null,
    candidate("1.0.2"),
    candidate("2.0.0"),
    { ...release, sha256: "bad" },
    { ...release, version: "1.0.5" },
    { ...release, zipUrl: "https://example.org/companion.zip" },
  ]) {
    assert.equal(await check(value), undefined);
  }
  assert.equal(
    await getSearchCompanionRelease("1.0.3", async () => {
      throw new Error("offline");
    }),
    undefined,
  );
});

test("Search verifies ZIP contents, scope, version and digest before accepting any files", async (t) => {
  const { release, bytes } = await fixture(t);
  const requests: string[] = [];
  const result = await downloadSearchCompanion(release, async (url) => {
    requests.push(String(url));
    return requests.length === 1
      ? Response.redirect("https://release-assets.githubusercontent.com/test")
      : new Response(bytes);
  });
  assert.deepEqual(requests, [release.zipUrl, "https://release-assets.githubusercontent.com/test"]);
  assert.equal(result.version, release.version);
  assert.equal(result.files["background.js"], "// verified test companion");
  await assert.rejects(
    downloadSearchCompanion(release, async () => new Response("tampered")),
    /checksum/,
  );
  await assert.rejects(
    downloadSearchCompanion(release, async () => new Response(new Uint8Array(1024 * 1024 + 1))),
    /too large/,
  );
  await assert.rejects(
    downloadSearchCompanion(release, async () => Response.redirect("http://example.org/file.zip")),
    /HTTPS/,
  );
  await assert.rejects(
    downloadSearchCompanion(release, async () => Response.redirect("https://example.org/file.zip")),
    /host/,
  );
  await assert.rejects(
    downloadSearchCompanion(
      { ...release, version: "1.0.5", zipUrl: searchReleaseLocation("1.0.5").zipUrl },
      async () => new Response(bytes),
    ),
    /version/,
  );
  for (const changes of [
    { name: "Other" },
    { permissions: ["tabs", "nativeMessaging", "history"] },
    { host_permissions: ["<all_urls>"] },
    { background: { service_worker: "other.js" } },
  ]) {
    const wrong = await fixture(t, release.version, changes);
    await assert.rejects(
      downloadSearchCompanion(wrong.release, async () => new Response(wrong.bytes)),
      /manifest/,
    );
  }
  const extra = await fixture(t, release.version, {}, true);
  await assert.rejects(
    downloadSearchCompanion(extra.release, async () => new Response(extra.bytes)),
    /Unexpected files/,
  );
});

test("Search reads distinct running versions and ignores failed profiles", async () => {
  const sessions = ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb", "cccccccccccccccc", "dddddddddddddddd"];
  const bridge = createLoader({
    "node:fs/promises": { readdir: async () => sessions.map((s) => s + ".sock") },
    "./bridge-request": {
      bridgeRequest: async (_dir, _label, session, { command }) => {
        assert.equal(command, "status");
        if (session === sessions[2]) throw new Error("offline");
        return { version: session === sessions[3] ? "1.0.4" : "1.0.3" };
      },
    },
  })("src/browsers/search-bridge.ts");
  assert.deepEqual(await bridge.getSearchCompanionVersions(), ["1.0.3", "1.0.4"]);
});

test("Search setup installs and upgrades the verified ZIP in place, then waits for a browser reload", async (t) => {
  const home = await temporary(t);
  const assetsPath = path.join(home, "assets");
  await cp("assets/search-companion", path.join(assetsPath, "search-companion"), { recursive: true });
  const source = await bundledSearchCompanion("assets");
  await writeFile(
    path.join(assetsPath, "search-companion/manifest.json"),
    JSON.stringify({ ...JSON.parse(source.files["manifest.json"]), version: "1.0.0" }),
  );
  let archive = await fixture(t, "1.0.1");
  let offline = false;
  let damaged = false;
  let versions: string[] = [];
  const failures: Error[] = [];
  const shown: string[] = [];
  const downloads: string[] = [];
  let load!: () => Promise<SearchSetupStatus>;
  let data: SearchSetupStatus | undefined;
  let loading = false;
  const view = renderer(
    {},
    {
      "node:os": { homedir: () => home },
      "swift:../../swift/app-hopper-native": { helperExecutablePath: async () => "/test/helper" },
      "@raycast/api": { environment: { assetsPath }, showInFinder: async (folder) => shown.push(folder) },
      "@raycast/utils": {
        usePromise: (fn) => {
          load = fn;
          return { data, isLoading: loading, revalidate() {} };
        },
        showFailureToast: async (error) => failures.push(error),
      },
      "./browsers/search-bridge": { getSearchCompanionVersions: async () => versions },
      "./browsers/search-companion": {
        bundledSearchCompanion,
        getSearchCompanionRelease: (version) =>
          getSearchCompanionRelease(version, async () =>
            offline ? Response.error() : Response.json({ companion: archive.release }),
          ),
        downloadSearchCompanion: (release: SearchCompanionRelease) =>
          downloadSearchCompanion(release, async (url) => {
            downloads.push(String(url));
            return new Response(damaged ? "corrupt" : archive.bytes);
          }),
      },
    },
    "src/search-integration.tsx",
  );
  const action = (title: string) => findAll(view.render(), (node) => node.props.title === title)[0]?.props.onAction;
  const refresh = async () => {
    data = await load();
    return view.render().props.markdown;
  };
  view.render();
  await refresh();
  assert(action("Use Bundled Search Companion"));
  assert.equal(downloads.length, 0);
  await action("Prepare Search Companion")();
  assert.deepEqual(downloads, [archive.release.zipUrl]);
  assert.equal(shown.length, 1);
  const folder = shown[0];
  const registration = path.join(
    home,
    "Library/Application Support/Google/Chrome/NativeMessagingHosts/app_hopper.search.json",
  );
  const manifest = path.join(folder, "manifest.json");
  const installed = await readFile(registration, "utf8");
  assert.equal(JSON.parse(await readFile(manifest, "utf8")).version, "1.0.1");
  versions = ["1.0.1"];
  archive = await fixture(t, "1.0.2");
  assert.match(await refresh(), /1.0.2 is available/);
  loading = true;
  assert.equal(action("Update Search Companion"), undefined);
  loading = false;
  damaged = true;
  await action("Update Search Companion")();
  assert.match(failures[0].message, /checksum/);
  assert.equal(JSON.parse(await readFile(manifest, "utf8")).version, "1.0.1");
  damaged = false;
  await action("Update Search Companion")();
  assert.match(await refresh(), /1.0.2 is installed. Reload/);
  assert.equal(action("Update Search Companion"), undefined);
  assert.equal(await readFile(registration, "utf8"), installed);
  assert.equal(shown.length, 1);
  await rm(path.join(folder, "background.js"));
  await refresh();
  await action("Repair Search Integration")();
  assert.equal(await readFile(path.join(folder, "background.js"), "utf8"), "// verified test companion");
  versions = ["1.0.2"];
  assert.doesNotMatch(await refresh(), /Reload/);
  offline = true;
  versions = [];
  await refresh();
  assert.equal(action("Update Search Companion"), undefined);
  await rm(registration);
  await action("Repair Search Integration")();
  assert.equal(await readFile(registration, "utf8"), installed);
  assert.equal(JSON.parse(await readFile(manifest, "utf8")).version, "1.0.2");
  assert.equal(downloads.length, 4);
  assert.equal(failures.length, 1);
});

test("offline Search setup offers the bundle without downgrading an installed or running version", async () => {
  const bundled = { ...(await bundledSearchCompanion("assets")), version: "1.0.0" };
  const status = { installed: false, versions: [], bundled };
  const first = searchSetup(status);
  assert(first.prepare);
  assert.match(first.markdown, /bundled version 1.0.0/);
  assert.equal(searchSetup({ ...status, versions: ["1.1.0"] }).prepare, false);
  assert.equal(searchSetup({ ...status, installed: true, version: "1.1.0" }).update, false);
});

test("release tooling publishes metadata only after the anonymous ZIP matches the packaged source", async (t) => {
  const home = await temporary(t);
  await cp("assets/search-companion", path.join(home, "assets/search-companion"), { recursive: true });
  const pin = path.join(home, "assets/search-companion-integration.json");
  const initial = JSON.stringify({ companion: null });
  await writeFile(pin, initial);
  const script = path.resolve("scripts/search-companion-release.ts");
  const run = (op: string, mock?: string) => {
    const args = ["--import", require.resolve("tsx")];
    if (mock) args.push("--import", "data:text/javascript," + encodeURIComponent(mock));
    execFileSync(process.execPath, [...args, script, op], {
      cwd: home,
      stdio: "pipe",
      env: { ...process.env, GITHUB_OUTPUT: undefined },
    });
  };
  run("package");
  const dist = path.join(home, "dist/search-companion");
  const config = path.join(dist, "search-companion-integration.json");
  const { companion } = JSON.parse(await readFile(config, "utf8"));
  const zip = path.join(dist, searchReleaseLocation(companion.version).name);
  const bytes = await readFile(zip);
  run("prepare");
  assert.deepEqual(await readFile(zip), bytes);
  assert.equal(await readFile(pin, "utf8"), initial);
  assert.throws(() => run("verify-download", 'globalThis.fetch = async () => new Response("bad")'), /checksum/);
  assert.equal(await readFile(pin, "utf8"), initial);
  run(
    "verify-download",
    `import {readFileSync} from 'node:fs';
    globalThis.fetch = async (url, options) => {
      if(url !== ${JSON.stringify(companion.zipUrl)} || options.headers) throw Error("unexpected request");
      return new Response(readFileSync(${JSON.stringify(zip)}));
    };`,
  );
  assert.deepEqual(JSON.parse(await readFile(pin, "utf8")), { companion });
  assert.throws(() => run("prepare"), /Increase/);
});
