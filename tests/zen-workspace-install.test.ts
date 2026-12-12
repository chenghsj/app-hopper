import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as files from "node:fs/promises";
import { compileBrowserScript } from "../scripts/compile-browser-script.ts";
import {
  changeZenWorkspaceBridge,
  getZenWorkspaceBridgeStatus,
  zenBridgeFiles,
  zenBridgeMarker,
} from "../src/browsers/zen-workspace-files.ts";
import createLoader from "./load-ts.ts";

async function makeTestZen(t: test.TestContext, bundle = "app.zen-browser.zen") {
  const root = await mkdtemp(path.join(tmpdir(), "zen-bridge-app-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = path.join(root, "Browser Copy.app");
  const resources = path.join(app, "Contents/Resources");
  await mkdir(resources, { recursive: true });
  await writeFile(
    path.join(app, "Contents/Info.plist"),
    `<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundle}</string></dict></plist>`,
  );
  return { app, resources, ...zenBridgeFiles(resources) };
}

test("Raycast installs the reviewed Zen script, updates an older copy, repairs partial setup and removes only its files", async (t) => {
  const { app, config, prefs } = await makeTestZen(t);
  const expected = zenBridgeMarker + "\n" + compileBrowserScript("companion/zen-workspace-bridge/bridge.ts");
  assert.equal(await readFile("assets/app-hopper-zen.cfg", "utf8"), expected);
  const status = () => getZenWorkspaceBridgeStatus(app);
  assert.equal(await status(), "missing");
  await changeZenWorkspaceBridge("install", app);
  assert.equal(await status(), "installed");
  assert.equal(await readFile(config, "utf8"), expected);
  assert.match(await readFile(prefs, "utf8"), /general\.config\.sandbox_enabled", false/);
  const other = path.join(path.dirname(prefs), "unrelated.js");
  await writeFile(other, "// unrelated");
  await writeFile(config, zenBridgeMarker + "\n// older copy");
  assert.equal(await status(), "outdated");
  await changeZenWorkspaceBridge("update", app);
  assert.equal(await readFile(config, "utf8"), expected);
  for (const file of [config, prefs]) {
    await rm(file);
    assert.equal(await status(), "incomplete");
    await changeZenWorkspaceBridge("update", app);
    assert.equal(await status(), "installed");
  }
  await changeZenWorkspaceBridge("remove", app);
  assert.equal(await status(), "missing");
  assert.equal(await readFile(other, "utf8"), "// unrelated");
});

test("Raycast refuses a different app, existing AutoConfig, unmanaged files and redirected Zen directories", async (t) => {
  const other = await makeTestZen(t, "org.mozilla.firefox");
  assert.equal(await getZenWorkspaceBridgeStatus(other.app), "unavailable");
  await assert.rejects(changeZenWorkspaceBridge("install", other.app), /verify/);
  const { app, resources, config, prefs } = await makeTestZen(t);
  const refuse = async () => {
    assert.equal(await getZenWorkspaceBridgeStatus(app), "conflict");
    await assert.rejects(changeZenWorkspaceBridge("install", app));
    await assert.rejects(changeZenWorkspaceBridge("update", app));
  };
  await symlink(other.resources, path.join(resources, "defaults"));
  await refuse();
  assert.deepEqual(await files.readdir(other.resources), []);
  await rm(path.join(resources, "defaults"));
  await mkdir(path.dirname(prefs), { recursive: true });
  const foreign = path.join(path.dirname(prefs), "other.js");
  await writeFile(foreign, 'pref("general.config.filename", "other.cfg");');
  await refuse();
  await assert.rejects(readFile(config), { code: "ENOENT" });
  await writeFile(config, zenBridgeMarker + "\n// previously installed");
  assert.equal(await getZenWorkspaceBridgeStatus(app), "removal-only");
  await assert.rejects(changeZenWorkspaceBridge("update", app), /AutoConfig/);
  await changeZenWorkspaceBridge("remove", app);
  assert.equal(await readFile(foreign, "utf8"), 'pref("general.config.filename", "other.cfg");');
  await assert.rejects(readFile(config), { code: "ENOENT" });
  await rm(foreign);
  await writeFile(config, "unmanaged");
  await refuse();
  await assert.rejects(changeZenWorkspaceBridge("remove", app), /unmanaged/);
  assert.equal(await readFile(config, "utf8"), "unmanaged");
});

test("Zen bridge deployment rejects changed assets and rolls back a failed loader write", async (t) => {
  const { app, resources, config, prefs } = await makeTestZen(t);
  const changed = createLoader({
    "../helpers/applescript": {
      execBinary: async () => ({ stdout: "app.zen-browser.zen" }),
      getRaycastPaths: () => ({ assetsPath: resources }),
    },
  })("src/browsers/zen-workspace-files.ts");
  await writeFile(config, zenBridgeMarker + "\n// unexpected");
  await assert.rejects(changed.changeZenWorkspaceBridge("install", app), /integrity/);
  const fail = createLoader({
    "node:fs/promises": {
      ...files,
      link: async (from: string, to: string) => {
        if (path.basename(to) === path.basename(prefs)) throw new Error("write denied");
        return files.link(from, to);
      },
    },
  })("src/browsers/zen-workspace-files.ts");
  await assert.rejects(fail.changeZenWorkspaceBridge("update", app), /write denied/);
  assert.equal(await readFile(config, "utf8"), zenBridgeMarker + "\n// unexpected");
  await rm(config);
  await assert.rejects(fail.changeZenWorkspaceBridge("install", app), /write denied/);
  assert.deepEqual(await files.readdir(resources), ["defaults"]);
  assert.deepEqual(await files.readdir(path.dirname(prefs)), []);
});

test("Zen workspace installer preserves existing AutoConfig and removes only owned files", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "zen-bridge-"));
  const run = (action: string) =>
    execFileSync(
      process.execPath,
      ["--import", "tsx", "scripts/zen-workspace-bridge.ts", action, "--resources", directory],
      {
        stdio: "pipe",
      },
    );
  try {
    await mkdir(path.join(directory, "defaults/pref"), { recursive: true });
    const other = path.join(directory, "defaults/pref/custom.js");
    await writeFile(other, 'pref("general.config.filename", "custom.cfg");');
    assert.throws(() => run("install"));
    assert.equal(await readFile(other, "utf8"), 'pref("general.config.filename", "custom.cfg");');
    await rm(other);
    run("install");
    assert.match(await readFile(path.join(directory, "app-hopper-zen.cfg"), "utf8"), /allStoredTabs/);
    run("install");
    const config = path.join(directory, "app-hopper-zen.cfg");
    const managed = await readFile(config, "utf8");
    await writeFile(config, "someone else's config");
    assert.throws(() => run("remove"), /unmanaged/);
    assert.match(await readFile(path.join(directory, "defaults/pref/app-hopper-zen.js"), "utf8"), /App Hopper/);
    await rm(config);
    await symlink(other, config);
    await writeFile(other, managed);
    assert.throws(() => run("remove"), /unmanaged/);
    assert.equal(await readFile(other, "utf8"), managed);
    await rm(config);
    await writeFile(config, managed);
    run("remove");
    run("remove");
    await assert.rejects(readFile(path.join(directory, "app-hopper-zen.cfg")), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
