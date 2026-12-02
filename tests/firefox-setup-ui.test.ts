import type { MockValue } from "./load-ts.ts";
import assert from "node:assert/strict";
import test from "node:test";
import createLoader from "./load-ts.ts";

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
    release,
  };
  const toast = { title: "", message: "", style: "", hide: async () => steps.push(["hide-progress"]) };
  const failures: { error: Error; title: string }[] = [];
  const busy = { current: false };
  let results: MockValue[] = [];
  const confirmations: string[] = [];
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
      confirmAlert: async ({ title }) => {
        confirmations.push(title);
        return options.confirm;
      },
      getApplications: async () => [{ bundleId: "app.zen-browser.zen", path: "/Test/Zen.app" }],
      showToast: async () => toast,
      open: async (target, application) => steps.push(["open", target, application]),
      useNavigation: () => ({ pop: () => steps.push(["back"]) }),
      popToRoot: async () => steps.push(["root"]),
    },
    "@raycast/utils": {
      showFailureToast: async (error, options) => failures.push({ error, title: options.title }),
      useCachedPromise: () => ({
        data: state,
        isLoading: options.loading,
        revalidate: () => {
          steps.push(["refresh"]);
        },
      }),
    },
    react: {
      useEffect: (effect) => effect(),
      useState: (initial) =>
        Array.isArray(initial)
          ? [
              results,
              (next: MockValue[]) => {
                results = next;
              },
            ]
          : [initial, () => {}],
      useRef: () => busy,
    },
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    "./browsers/firefox": {
      removeCompanionSessions: async (id) => {
        steps.push([`uninstall-${id}`]);
        return { profiles: options.removed ? {} : { older: "manual", temporary: "requested-verify" } };
      },
      disconnectFirefoxBridges: async () => {
        steps.push(["stop"]);
        state.connected = false;
      },
    },
    "./browsers/zen-workspace-files": {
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
      installFirefoxHost: async (id) => {
        targets.push(id);
        steps.push(["install"]);
        state.installed = true;
      },
      removeFirefoxHost: async (disconnect, id) => {
        steps.push(["remove"]);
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
  assert.deepEqual(steps.at(-1), ["root"]);
});

test("complete Zen removal confirms once, cleans the selected app and explains remaining profiles", async () => {
  const action = "Remove Zen Integration Completely";
  assert.equal(find(setup(release).render(), action), undefined);
  const { render, steps, options, failures, toast } = setup(null, "zen");
  options.confirm = false;
  await find(render(), action).props.onAction();
  assert.equal(steps.length, 0);
  options.confirm = true;
  options.bridgeFailure = true;
  await find(render(), action).props.onAction();
  assert.equal(failures[0].error.message, "Unmanaged file");
  assert(!steps.some(([step]) => step === "uninstall-zen"));
  steps.length = 0;
  options.bridgeFailure = false;
  await find(render(), action).props.onAction();
  assert.deepEqual(steps, [["bridge", "/Test/Zen.app/Contents/Resources"], ["remove"], ["uninstall-zen"], ["refresh"]]);
  assert.match(toast.message, /Restart Zen/);
  assert.match(toast.message, /1 connected Zen profile/);
  assert.match(toast.message, /offline/);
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
    assert.deepEqual(targets, [browser, browser, browser, browser]);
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
  assert(find(render(), "Repair Local Helper"));
  state.installed = false;
  assert.match(render().props.markdown, /Repair the local helper before restarting Firefox/);
});

test("removal can be canceled, otherwise stops local integration and explains separate companion removal", async () => {
  const { render, state, steps, options, toast } = setup(release);
  state.installed = state.connected = true;
  options.confirm = false;
  await find(render(), "Remove Local Integration").props.onAction();
  assert.deepEqual(steps, []);
  options.confirm = true;
  await find(render(), "Remove Local Integration").props.onAction();
  assert.deepEqual(steps, [["remove"], ["stop"], ["refresh"]]);
  assert.equal(toast.title, "Local integration removed");
  assert.match(toast.message, /remove the companion from Firefox/);
  assert.match(render().props.markdown, /Not enabled/);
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
