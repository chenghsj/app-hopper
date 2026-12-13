import assert from "node:assert/strict";
import test from "node:test";
import { firefoxSetup, type IntegrationStatus } from "../src/firefox-setup";

const release = { version: "1.0.4", xpiUrl: "https://example.org/companion.xpi", sha256: "a".repeat(64) };
const connected: IntegrationStatus = {
  installed: true,
  registered: true,
  connected: true,
  versions: [release.version],
  release,
  bridge: "missing",
};

test("Zen prioritizes an available companion update, then the bridge, without offering a downgrade", () => {
  function choices(versions: string[]) {
    const { actions, markdown } = firefoxSetup({ browserId: "zen", data: { ...connected, versions } });
    return { titles: actions.slice(0, 3).map((a) => a.title), markdown };
  }
  const older = choices(["1.0.3", "1.0.4"]);
  assert.deepEqual(older.titles, ["Update Zen Companion", "Check Connection", "Install Workspace Bridge"]);
  assert.match(older.markdown, /Choose Update Zen Companion/);
  assert.deepEqual(choices(["1.0.4"]).titles, [
    "Install Workspace Bridge",
    "Check Connection",
    "Reinstall Zen Companion",
  ]);
  const newer = choices(["1.1.0"]);
  assert.deepEqual(newer.titles, ["Install Workspace Bridge", "Check Connection", "Manage Zen Companion"]);
  assert.doesNotMatch(newer.markdown, /Choose Update Zen Companion/);
});

test("a version reply does not establish connectivity or make a signed release available", () => {
  for (const browserId of ["firefox", "zen"] as const) {
    const offline = { ...connected, connected: false, release: null };
    const { markdown, actions } = firefoxSetup({ browserId, data: offline });
    assert.match(markdown, /Not connected/);
    assert(!actions.some((a) => a.kind === "companion"));
    assert(actions.some((a) => a.title === "Repair Local Helper"));
    const repair = firefoxSetup({ browserId, data: { ...connected, installed: false, release: null } });
    assert.match(repair.markdown, /Repair the local helper before restarting/);
    assert(repair.actions.some((a) => a.title === "Repair Local Helper"));
    const newer = firefoxSetup({
      browserId,
      data: { ...offline, installed: false, registered: false, versions: ["2.0.0"], release },
    });
    assert(!newer.actions.some((a) => a.kind === "companion"));
    assert.doesNotMatch(newer.markdown, /Choose Enable/);
  }
});

test("only Zen can prepare a new helper or offer bridge operations", () => {
  const data = { ...connected, installed: false, registered: false, connected: false, versions: [], release: null };
  const firefox = firefoxSetup({ browserId: "firefox", data });
  assert.deepEqual(
    firefox.actions.map((a) => a.kind),
    ["check", "manage", "remove"],
  );
  assert.doesNotMatch(firefox.markdown, /Workspace Bridge/);
  const zen = firefoxSetup({ browserId: "zen", data: { ...data, bridge: "conflict" } });
  assert.equal(zen.actions[0].title, "Prepare Local Helper");
  assert.match(zen.markdown, /Setup blocked/);
  assert(!zen.actions.some((a) => a.kind === "bridge"));
});

test("refresh, errors and cleanup suspend configuration, and only failed cleanup permits a retry", () => {
  const state = { browserId: "zen" as const, data: { ...connected, bridge: "outdated" as const } };
  const kinds = (flags: Partial<Parameters<typeof firefoxSetup>[0]>) =>
    firefoxSetup({ ...state, ...flags }).actions.map((a) => a.kind);
  const error = new Error("failed");
  const cleanup = { message: "Removed" };
  assert.deepEqual(kinds({ isLoading: true }), ["check", "manage", "remove"]);
  assert.deepEqual(kinds({ error }), ["check", "manage", "remove"]);
  assert.deepEqual(kinds({ isBusy: true }), ["check", "manage"]);
  assert.deepEqual(kinds({ cleanup }), ["check", "manage"]);
  assert.deepEqual(kinds({ cleanup: { ...cleanup, error } }), ["check", "manage", "remove"]);
});
