import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { compileBrowserScript } from "../scripts/compile-browser-script";

const source = compileBrowserScript("companion/zen-workspace-bridge/bridge.ts");
test("AutoConfig loads without Browser Console globals and waits for browser startup", () => {
  const observers = new Map<string, { observe: () => void }>();
  const callbacks: Array<() => void> = [];
  const stored = [
    { id: 20, title: "Other space", space: "b" },
    { id: 21, title: "Shared", space: "foreign" },
    { id: 22, title: "about:blank", space: "foreign" },
    { id: 23, title: "about:blank", space: "b" },
    { id: 24, title: "Unassigned", space: "" },
    { id: 25, title: "Glance", space: "foreign" },
  ].map((tab) => ({
    ...tab,
    hasAttribute: (attribute: string) =>
      (attribute === "zen-essential" && tab.id === 21) || (attribute === "zen-glance-tab" && tab.id === 25),
    getAttribute: (attribute: string) => (attribute === "zen-workspace-id" ? tab.space : ""),
  }));
  type Tab = (typeof stored)[number];
  const wrapper = {
    getTabs: function* (): Generator<Tab> {
      yield { ...stored[0], title: "current" };
    },
    convert() {
      return {
        tabs: Array.from(this.getTabs(), (tab) => ({
          id: tab.id,
          appHopperSpace: undefined as { name: string } | undefined,
        })),
      };
    },
  };
  const original = wrapper.getTabs;
  const originalConvert = wrapper.convert;
  const extension = {
    canAccessWindow: (win: { private: boolean }) => !win.private,
    windowManager: { getWrapper: () => wrapper },
    tabManager: {
      getWrapper: (tab: Tab) => tab,
      get: (id: number) => ({ nativeTab: stored.find((tab) => tab.id === id) }),
    },
  };
  const win = {
    private: false,
    closed: false,
    gZenWorkspaces: { activeWorkspace: "b", allStoredTabs: stored, getWorkspaces: () => [{ uuid: "b", name: "Work" }] },
    WebExtensionPolicy: {
      getByID: (id: string) => {
        assert.equal(id, "app-hopper-firefox@chenghsj");
        return { extension };
      },
    },
  };
  const services = {
    obs: {
      addObserver: (fn: { observe: () => void }, topic: string) => observers.set(topic, fn),
      removeObserver: (_: unknown, topic: string) => observers.delete(topic),
    },
    wm: { getEnumerator: () => [win] },
  };
  const context = vm.createContext({
    Services: services,
    ChromeUtils: {
      importESModule: (uri: string) =>
        uri.includes("Timer")
          ? {
              setInterval: (fn: () => void) => {
                callbacks.push(fn);
                return 1;
              },
              clearInterval: () => {},
            }
          : (() => {
              throw new Error("Unexpected module import");
            })(),
    },
  });
  assert.doesNotThrow(() => vm.runInContext(source, context));
  assert.equal(wrapper.getTabs, original, "startup must not patch prematurely");
  observers.get("browser-delayed-startup-finished")?.observe();
  callbacks.forEach((fn) => fn());
  assert.equal([...wrapper.getTabs()][0].title, "Other space");
  assert.deepEqual(
    wrapper.convert().tabs.map((tab) => [tab.id, tab.appHopperSpace?.name]),
    [
      [20, "Work"],
      [21, undefined],
      [23, "Work"],
      [24, undefined],
      [25, undefined],
    ],
    "Omit the synced copy owned by a foreign Space and keep the real blank tab and shared tabs",
  );
  win.gZenWorkspaces.getWorkspaces = () => [];
  assert.equal(wrapper.convert().tabs.length, stored.length, "A starting window has an incomplete Space list");
  win.gZenWorkspaces.getWorkspaces = () => [{ uuid: "foreign", name: "Other window" }];
  win.gZenWorkspaces.activeWorkspace = "foreign";
  assert.equal(wrapper.convert().tabs.find((tab) => tab.id === 22)?.appHopperSpace?.name, "Other window");
  win.gZenWorkspaces.activeWorkspace = "b";
  win.gZenWorkspaces.getWorkspaces = () => [{ uuid: "b", name: "Renamed" }];
  assert.equal(wrapper.convert().tabs[0].appHopperSpace?.name, "Renamed");
  win.private = true;
  assert.equal(wrapper.convert().tabs.length, 0);
  context.appHopperZenBridge.stop();
  assert.equal(wrapper.getTabs, original);
  assert.equal(wrapper.convert, originalConvert);
});

test("optional bridge import failures do not escape into AutoConfig", () => {
  const errors: unknown[] = [];
  const context = vm.createContext({
    ChromeUtils: {
      importESModule: () => {
        throw new Error("Module unavailable at startup");
      },
    },
    Services: { console: { logStringMessage: (message: string) => errors.push(message) } },
  });
  assert.doesNotThrow(() => vm.runInContext(source, context));
  assert.equal(errors.length, 1);
});

test("missing startup services and logger still cannot abort AutoConfig", () => {
  const context = vm.createContext({
    ChromeUtils: { importESModule: () => ({}) },
  });
  assert.doesNotThrow(() => vm.runInContext(source, context));
});
