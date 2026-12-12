import type { MockValue } from "./load-ts.ts";
import assert from "node:assert/strict";
import test from "node:test";
import createLoader from "./load-ts.ts";
import type { CleanupResult } from "../src/browser-integration-cleanup";
import type { ZenBridgeStatus } from "../src/browsers/zen-workspace-files";

const { hasFirefoxCompanionUpdate } = createLoader({ "../helpers/applescript": {}, "./firefox-integration": {} })(
  "src/browsers/firefox-companion.ts",
);

function find(node: MockValue, title: string): MockValue {
  if (Array.isArray(node)) return node.map((child) => find(child, title)).find(Boolean);
  if (!node || typeof node !== "object") return;
  if (node.props?.title === title) return node;
  return find(node.props?.children, title) || find(node.props?.actions, title);
}

function setup(
  release: { version: string; xpiUrl: string; sha256: string } | null,
  browserId: "firefox" | "zen" = "firefox",
) {
  const targets: string[] = [];
  const steps: string[][] = [];
  const state = {
    installed: false,
    registered: false,
    connected: false,
    versions: [] as string[],
    bridge: (browserId === "zen" ? "missing" : undefined) as ZenBridgeStatus | undefined,
    release,
  };
  const toast = { title: "", message: "", style: "", hide: async () => steps.push(["hide-progress"]) };
  const failures: { error: Error; title: string }[] = [];
  const busy = { current: false };
  let results: CleanupResult[] = [];
  let cleanup: CleanupResult | undefined;
  const confirmations: string[] = [];
  const warnings: string[] = [];
  let checkStatus: () => Promise<typeof state>;
  const options = {
    confirm: true,
    downloadFailure: false,
    bridgeFailure: false,
    cacheFailure: false,
    removed: false,
    loading: false,
  };
  const load = createLoader({
    "@raycast/api": {
      Action: Object.assign(() => {}, { Push: () => {}, Style: { Destructive: "destructive" } }),
      ActionPanel: () => {},
      Detail: () => {},
      Icon: {},
      Alert: { ActionStyle: { Destructive: "destructive" } },
      Keyboard: { Shortcut: { Common: {} } },
      Toast: { Style: { Animated: "animated", Success: "success", Failure: "failure" } },
      confirmAlert: async ({ title, message }) => {
        confirmations.push(title);
        warnings.push(message);
        return options.confirm;
      },
      getApplications: async () => [{ bundleId: "app.zen-browser.zen", path: "/Test/Zen.app" }],
      showToast: async () => toast,
      open: async (target, application) => steps.push(["open", target, application]),
      useNavigation: () => ({ pop: () => steps.push(["back"]) }),
    },
    "@raycast/utils": {
      showFailureToast: async (error, options) => failures.push({ error, title: options.title }),
      useCachedPromise: (loadStatus, args) => {
        checkStatus = () => loadStatus(...args);
        return {
          data: state,
          isLoading: options.loading,
          revalidate: () => {
            steps.push(["refresh"]);
          },
        };
      },
    },
    react: {
      useEffect: (effect) => effect(),
      useState: (initial) => {
        if (Array.isArray(initial)) return [results, (next: CleanupResult[]) => (results = next)];
        if (initial === undefined) return [cleanup, (next?: CleanupResult) => (cleanup = next)];
        return [initial, () => {}];
      },
      useRef: () => busy,
    },
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    "./browsers/firefox": {
      isFirefoxBridgeConnected: async () => state.connected,
      getFirefoxCompanionVersions: async () => state.versions,
      removeCompanionSessions: async (id) => {
        steps.push([`uninstall-${id}`]);
        state.connected = false;
        return { profiles: options.removed ? {} : { older: "manual", temporary: "requested-verify" } };
      },
    },
    "./browsers/zen-workspace-files": {
      getZenWorkspaceBridgeStatus: async (appPath: string) => {
        steps.push(["status", appPath]);
        return state.bridge;
      },
      changeZenWorkspaceBridge: async (action: string, appPath: string) => {
        steps.push([action, appPath]);
        if (options.bridgeFailure) throw new Error("Could not write bridge");
        state.bridge = action === "remove" ? "missing" : "installed";
      },
      removeZenWorkspaceBridge: async (resources) => {
        steps.push(["bridge", resources]);
        if (options.bridgeFailure) throw new Error("Unmanaged file");
        return !options.removed;
      },
    },
    "./browsers/firefox-companion": {
      getFirefoxCompanionRelease: async () => release,
      downloadFirefoxCompanion: async (selected, _fetch, id) => {
        assert.deepEqual(selected, state.release);
        targets.push(id);
        steps.push(["download"]);
        if (options.downloadFailure) throw new Error("Checksum mismatch");
        return "/private/companion.xpi";
      },
      hasFirefoxCompanionUpdate,
    },
    "./browsers/firefox-integration": {
      isFirefoxHostInstalled: async () => state.installed,
      hasFirefoxHostRegistration: async () => state.registered,
      installFirefoxHost: async (id) => {
        targets.push(id);
        steps.push(["install"]);
        state.installed = true;
      },
      removeFirefoxHost: async (disconnect, id) => {
        steps.push(["remove", id]);
        await disconnect();
        if (options.cacheFailure && id === "zen") throw new Error("Cache is busy");
        state.installed = false;
      },
    },
  });
  const { FirefoxIntegrationView } = load("src/firefox-integration.tsx");
  const { default: manager } = load("src/manage-zen-integration.tsx");
  return {
    manager,
    confirmations,
    warnings,
    checkStatus: () => checkStatus(),
    render: () => FirefoxIntegrationView({ browserId, appPath: "/Test/Zen.app" }),
    state,
    steps,
    options,
    toast,
    busy,
    targets,
    failures,
  };
}

const release = { version: "1.0.0", xpiUrl: "https://example.com/signed.xpi", sha256: "a".repeat(64) };

test("Zen reads bridge state for the selected app independently of the companion and Firefox never checks it", async () => {
  const setupZen = setup(release, "zen");
  setupZen.state.installed = setupZen.state.connected = true;
  setupZen.state.versions = [release.version];
  const view = setupZen.render();
  assert.equal((await setupZen.checkStatus()).bridge, "missing");
  assert.deepEqual(setupZen.steps, [["status", "/Test/Zen.app"]]);
  assert.match(view.props.markdown, /Connected.*companion[\s\S]+Workspace Bridge[\s\S]+Not installed/);
  assert.match(view.props.markdown, /disables the AutoConfig sandbox/);
  assert.match(view.props.markdown, /⌥⌘S/);
  const firefox = setup(release);
  assert.doesNotMatch(firefox.render().props.markdown, /Workspace Bridge/);
  assert.equal((await firefox.checkStatus()).bridge, undefined);
  assert.deepEqual(firefox.steps, []);
});

test("Zen bridge actions require confirmation, refresh status and leave companion and host alone", async () => {
  const { state, render, steps, options, warnings, toast, targets } = setup(release, "zen");
  state.installed = state.connected = true;
  for (const [status, action] of [
    ["missing", "install"],
    ["outdated", "update"],
    ["incomplete", "update"],
    ["installed", "remove"],
    ["removal-only", "remove"],
  ] as const) {
    state.bridge = status;
    const title = action[0].toUpperCase() + action.slice(1) + " Workspace Bridge";
    const button = find(render(), title);
    steps.length = 0;
    options.confirm = false;
    await button.props.onAction();
    assert.deepEqual(steps, []);
    assert.match(warnings.at(-1)!, /\/Test\/Zen\.app/);
    assert.match(warnings.at(-1)!, action === "remove" ? /stay installed/ : /AutoConfig sandbox.*browser privileges/);
    options.confirm = true;
    await button.props.onAction();
    assert.deepEqual(steps, [[action, "/Test/Zen.app"], ["refresh"]]);
    assert.match(toast.message, /reopen Zen/);
    assert.equal(state.bridge, action === "remove" ? "missing" : "installed");
    assert.equal(state.connected, true);
    assert.equal(state.installed, true);
  }
  assert.deepEqual(targets, []);
});

test("Zen disables bridge changes while checking or blocked and reports write errors without claiming success", async () => {
  const { render, state, options, failures, steps } = setup(release, "zen");
  for (const status of ["conflict", "unavailable"] as const) {
    state.bridge = status;
    const view = render();
    assert.match(view.props.markdown, /blocked|Could not verify/);
    for (const action of ["Install", "Update", "Remove"])
      assert.equal(find(view, action + " Workspace Bridge"), undefined);
    assert(find(view, "Enable Zen Integration"));
  }
  state.bridge = "removal-only";
  assert(find(render(), "Remove Workspace Bridge"));
  assert.equal(find(render(), "Update Workspace Bridge"), undefined);
  state.bridge = "missing";
  options.loading = true;
  assert.equal(find(render(), "Install Workspace Bridge"), undefined);
  options.loading = false;
  options.bridgeFailure = true;
  await find(render(), "Install Workspace Bridge").props.onAction();
  assert.match(failures[0].error.message, /Could not write bridge/);
  assert.deepEqual(steps.at(-1), ["refresh"]);
  assert.equal(state.bridge, "missing");
});

test("retry clears a cache error and preserves Zen restart, manual removal and temporary add-on verification", async () => {
  const { manager, options } = setup(null);
  options.cacheFailure = true;
  await find(manager(), "Remove All Browser Integrations").props.onAction();
  assert.match(manager().props.markdown, /Cache is busy/);
  options.cacheFailure = false;
  options.removed = true;
  await find(manager(), "Retry Failed Cleanup").props.onAction();
  const report = manager().props.markdown.split("## Zen")[1];
  assert.doesNotMatch(report, /Cache is busy/);
  assert.match(report, /Restart Zen/);
  assert.match(report, /finish removing App Hopper Companion in 1 connected Zen profile/);
  assert.match(report, /Check about:addons in 1 connected Zen profile for a restored copy/);
});

test("bulk cleanup confirms once and reports each browser even if one needs a retry", async () => {
  const { manager, options, steps, confirmations } = setup(null);
  const remove = () => find(manager(), "Remove All Browser Integrations").props.onAction();
  options.confirm = false;
  await remove();
  assert.equal(steps.length, 0);
  options.confirm = true;
  options.bridgeFailure = true;
  await remove();
  assert.equal(confirmations.length, 2);
  assert.equal(steps.filter(([step]) => step === "uninstall-firefox").length, 1);
  assert(!steps.some(([step]) => step === "uninstall-zen"));
  assert.match(manager().props.markdown, /## Firefox[\s\S]*Local helper cleanup finished/);
  assert.match(manager().props.markdown, /## Zen[\s\S]*Unmanaged file/);
  steps.length = 0;
  options.bridgeFailure = false;
  await find(manager(), "Retry Failed Cleanup").props.onAction();
  assert.equal(confirmations[2], "Retry Zen Cleanup?");
  assert.deepEqual(
    steps.filter(([step]) => step.startsWith("uninstall-")),
    [["uninstall-zen"]],
  );
  assert.match(
    manager().props.markdown,
    /Open about:addons to finish removing App Hopper Companion in 1 connected Firefox profile/,
  );
  assert.match(manager().props.markdown, /Restart Zen/);
  assert.match(manager().props.markdown, /closed or disconnected/);
  await find(manager(), "Back").props.onAction();
  assert.deepEqual(steps.at(-1), ["back"]);
});

test("Zen removal confirms once, cleans the selected app and explains remaining profiles", async () => {
  const action = "Remove Zen Integration";
  assert.equal(find(setup(release).render(), action), undefined);
  const { render, steps, options, failures, toast, warnings, confirmations, state } = setup(null, "zen");
  state.bridge = "installed";
  assert(find(render(), "Remove Workspace Bridge"));
  assert.equal(find(render(), "Remove Local Integration"), undefined);
  assert.equal(find(render(), "Remove Firefox Integration"), undefined);
  options.confirm = false;
  await find(render(), action).props.onAction();
  assert.equal(steps.length, 0);
  assert.deepEqual(confirmations, ["Remove Zen Integration?"]);
  assert.match(warnings[0], /Zen Workspace Bridge/);
  assert.doesNotMatch(warnings[0], /Firefox/);
  options.confirm = true;
  options.bridgeFailure = true;
  await find(render(), action).props.onAction();
  assert.equal(failures[0].error.message, "Unmanaged file");
  assert(!steps.some(([step]) => step === "uninstall-zen"));
  steps.length = 0;
  options.bridgeFailure = false;
  await find(render(), action).props.onAction();
  assert.deepEqual(steps, [
    ["bridge", "/Test/Zen.app/Contents/Resources"],
    ["remove", "zen"],
    ["uninstall-zen"],
    ["refresh"],
  ]);
  assert.match(toast.message, /Restart Zen/);
  assert.match(toast.message, /1 connected Zen profile/);
  assert.match(render().props.markdown, /Zen profiles that were offline/);
  assert.doesNotMatch(render().props.markdown, /Unmanaged file/);
  assert.equal(find(render(), "Remove Workspace Bridge"), undefined);
  assert.equal(find(render(), "Prepare Local Helper"), undefined);
});

test("retrying a single browser cleanup retains profile and restart instructions after a partial failure", async () => {
  const { render, options } = setup(release, "zen");
  const remove = () => find(render(), "Remove Zen Integration").props.onAction();
  options.cacheFailure = true;
  await remove();
  assert.match(render().props.markdown, /Cache is busy/);
  options.cacheFailure = false;
  options.removed = true;
  await remove();
  const report = render().props.markdown;
  assert.doesNotMatch(report, /Cache is busy/);
  assert.match(report, /Restart Zen/);
  assert.match(report, /1 connected Zen profile for a restored copy/);
});

test("Firefox setup downloads a verified XPI before installing the helper and opening Firefox, then offers updates", async () => {
  const { render, state, steps, toast, options, busy, failures } = setup(release);
  await find(render(), "Enable Firefox Integration").props.onAction();
  assert.deepEqual(steps, [
    ["download"],
    ["install"],
    ["open", "/private/companion.xpi", "org.mozilla.firefox"],
    ["refresh"],
  ]);
  assert.equal(toast.title, "Confirm installation in Firefox");
  assert.match(render().props.markdown, /Click the companion's toolbar button/);
  state.connected = true;
  state.versions = ["0.9.0"];
  assert.match(render().props.markdown, /Companion 1.0.0 is available. Choose Update Firefox Companion/);
  assert(find(render(), "Update Firefox Companion"));
  state.versions = ["1.0.0"];
  assert(find(render(), "Reinstall Firefox Companion"));
  steps.length = 0;
  options.downloadFailure = true;
  await find(render(), "Reinstall Firefox Companion").props.onAction();
  assert.deepEqual(steps, [["download"], ["hide-progress"], ["refresh"]]);
  assert.equal(failures[0].title, "Firefox integration could not be changed");
  assert.equal(failures[0].error.message, "Checksum mismatch");
  assert.equal(busy.current, false);
  state.versions = ["1.2.0"];
  assert.equal(
    find(render(), "Reinstall Firefox Companion"),
    undefined,
    "do not offer a fallback older than the connected release",
  );
  steps.length = 0;
  assert.equal(find(render(), "Repair Local Helper"), undefined);
  state.installed = false;
  await find(render(), "Repair Local Helper").props.onAction();
  assert.deepEqual(steps, [["install"], ["refresh"]], "repair should not redownload or reinstall the companion");
  steps.length = 0;
  await find(render(), "Manage Firefox Companion").props.onAction();
  assert.deepEqual(steps, [["open", "about:addons", "org.mozilla.firefox"]]);
});

test("Firefox and Zen use the resolved release for setup and old-profile updates after refreshing cached status", async () => {
  for (const browser of ["firefox", "zen"] as const) {
    const name = browser === "zen" ? "Zen" : "Firefox";
    const { state, render, options, targets } = setup(release, browser);
    options.loading = true;
    assert.equal(find(render(), `Enable ${name} Integration`), undefined);
    options.loading = false;
    state.release = { ...release, version: "1.0.4" };
    await find(render(), `Enable ${name} Integration`).props.onAction();
    state.connected = true;
    state.versions = ["1.0.3"];
    await find(render(), `Update ${name} Companion`).props.onAction();
    assert.deepEqual(targets, [browser, browser, browser], "updating a companion preserves the installed helper");
  }
});

test("unconfigured signed download never claims installation is ready or exposes a broken install action", () => {
  const { render, state } = setup(null);
  assert.match(render().props.markdown, /signed companion download is not available/);
  assert.equal(find(render(), "Enable Firefox Integration"), undefined);
  assert.equal(find(render(), "Repair Local Helper"), undefined);
  state.registered = true;
  assert(find(render(), "Repair Local Helper"));
  assert.match(render().props.markdown, /needs repair/);
  state.installed = true;
  assert(find(render(), "Repair Local Helper"));
  assert.match(render().props.markdown, /Click the companion's toolbar button/);
  assert.doesNotMatch(render().props.markdown, /download is not available/);
  state.connected = true;
  state.versions = ["1.0.0"];
  assert.equal(render().props.markdown, "# Firefox Integration\n\nConnected — companion 1.0.0.");
  assert(find(render(), "Check Connection"));
  assert.equal(find(render(), "Repair Local Helper"), undefined);
  state.installed = false;
  assert(find(render(), "Repair Local Helper"));
  assert.match(render().props.markdown, /Repair the local helper before restarting Firefox/);
});

test("Firefox removal can be canceled and only requests removal from Firefox companions", async () => {
  const { render, state, steps, options, toast, confirmations, warnings } = setup(release);
  state.installed = state.connected = true;
  const remove = () => find(render(), "Remove Firefox Integration").props.onAction();
  assert.equal(find(render(), "Remove Local Integration"), undefined);
  assert.equal(find(render(), "Remove Workspace Bridge"), undefined);
  options.confirm = false;
  await remove();
  assert.deepEqual(steps, []);
  assert.deepEqual(confirmations, ["Remove Firefox Integration?"]);
  assert.match(warnings[0], /Connected Firefox companions will be asked to uninstall/);
  assert.doesNotMatch(warnings[0], /Zen|Workspace Bridge/);
  options.confirm = true;
  await remove();
  assert.deepEqual(steps, [["remove", "firefox"], ["uninstall-firefox"], ["refresh"]]);
  assert.equal(toast.title, "Local Firefox integration removed");
  const result = render();
  assert.match(result.props.markdown, /Not enabled/);
  assert.match(result.props.markdown, /finish removing App Hopper Companion in 1 connected Firefox profile/);
  assert.match(result.props.markdown, /Firefox profiles that were offline/);
  assert.doesNotMatch(result.props.markdown, /Zen|Enable Firefox Integration/);
  assert(find(result, "Manage Firefox Companion"));
  assert.equal(find(result, "Enable Firefox Integration"), undefined);
  assert.equal(find(result, "Remove Firefox Integration"), undefined);
  await find(result, "Check Connection").props.onAction();
  assert(find(render(), "Enable Firefox Integration"));
});

test("Zen setup opens the shared companion in Zen and exposes helper preparation without a signed release", async () => {
  const enabled = setup(release, "zen");
  await find(enabled.render(), "Enable Zen Integration").props.onAction();
  assert.deepEqual(enabled.targets, ["zen", "zen"]);
  assert(enabled.steps.some((step) => step[0] === "open" && step[2] === "app.zen-browser.zen"));
  assert.equal(enabled.toast.title, "Confirm installation in Zen");
  assert.match(enabled.render().props.markdown, /^# Zen Integration/);
  assert.equal(find(enabled.render(), "Enable Firefox Integration"), undefined);
  const unavailable = setup(null, "zen");
  assert.equal(find(unavailable.render(), "Enable Zen Integration"), undefined);
  await find(unavailable.render(), "Prepare Local Helper").props.onAction();
  assert.deepEqual(unavailable.targets, ["zen"]);
});

test("Zen companion setup has no separate cross-Space search switch", () => {
  const view = setup(release, "zen").render();
  assert.equal(find(view, "Enable Cross-Space Search"), undefined);
  assert.equal(find(view, "Disable Cross-Space Search"), undefined);
});
