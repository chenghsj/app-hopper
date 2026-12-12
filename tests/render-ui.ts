import createLoader from "./load-ts.ts";
import type { MockValue, MockModules } from "./load-ts.ts";

export type TestNode = { type: MockValue; props: Record<string, MockValue> };

function findAll(node: MockValue, predicate: (node: TestNode) => boolean): TestNode[] {
  if (Array.isArray(node)) return node.flatMap((child) => findAll(child, predicate));
  if (!node || typeof node !== "object") return [];
  return [
    ...(predicate(node) ? [node] : []),
    ...findAll(node.props?.children, predicate),
    ...findAll(node.props?.actions, predicate),
  ];
}

function renderer(
  snapshot: Record<string, MockValue>,
  mocks: MockModules = {},
  file = "src/app-hopper.tsx",
  exportName = "default",
  props = {},
) {
  const component = (name: string) =>
    Object.assign(() => {}, {
      Item: `${name}.Item`,
      Section: `${name}.Section`,
      EmptyView: `${name}.EmptyView`,
      Push: `${name}.Push`,
    });
  const ui: Record<string, MockValue> = {
    Action: component("Action"),
    ActionPanel: component("ActionPanel"),
    List: component("List"),
    Detail: component("Detail"),
    Icon: {
      Minus: "minus",
      Tack: "tack",
      AppWindow: "app-window",
      AppWindowList: "windows",
      List: "list",
      Globe: "globe",
      ArrowRight: "arrow-right",
      MagnifyingGlass: "magnifying-glass",
    },
    Keyboard: { Shortcut: { Common: { Refresh: {} } } },
    Toast: { Style: { Failure: "failure" } },
    PopToRootType: { Immediate: "immediate" },
    useNavigation: () => ({ push() {} }),
    closeMainWindow: async () => {},
    showToast: async () => {},
  };
  ui.Action.Style = { Destructive: "destructive" };
  ui.List.Dropdown = component("List.Dropdown");
  Object.assign(ui, mocks["@raycast/api"]);
  let cursor = 0;
  const state: MockValue[] = [];
  let layoutEffects: (() => void)[] = [];
  const effectDependencies = new Map<number, MockValue[]>();
  const effectCleanups = new Map<number, () => void>();
  const useEffect = (effect: () => (() => void) | void, dependencies: MockValue[]) => {
    const index = cursor++;
    const previous = effectDependencies.get(index);
    if (
      previous &&
      previous.length === dependencies.length &&
      previous.every((value, i) => Object.is(value, dependencies[i]))
    ) {
      return;
    }
    effectDependencies.set(index, dependencies);
    layoutEffects.push(() => {
      effectCleanups.get(index)?.();
      const cleanup = effect();
      if (cleanup) effectCleanups.set(index, cleanup);
      else effectCleanups.delete(index);
    });
  };
  const useState = (initial: MockValue) => {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
    return [
      state[index],
      (value: MockValue) => {
        state[index] = typeof value === "function" ? value(state[index]) : value;
      },
    ];
  };
  const load = createLoader({
    react: {
      useMemo: (fn) => fn(),
      useEffect,
      useSyncExternalStore: (_subscribe, get) => get(),
      useLayoutEffect: (effect) => layoutEffects.push(effect),
      useCallback: (fn) => fn,
      useRef: (initial) => useState(() => ({ current: initial }))[0],
      useState,
    },
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    "./use-window-search": {
      useWindowSearch: () => ({ ...snapshot, isLoading: false, removeWindow() {}, refreshWindows() {} }),
    },
    "./firefox-integration": {},
    "./runtime-environment": {
      useRuntimeEnvironment: () => ({ status: { kind: "ready" }, revalidate() {} }),
    },
    ...mocks,
    "@raycast/api": ui,
    "@raycast/utils": {
      showFailureToast: async () => {},
      useCachedState: (_key, initial) => useState(initial),
      useCachedPromise: (_load, _args, options) => ({
        data: options?.initialData ?? snapshot.browserWindows ?? [],
        isLoading: false,
        revalidate() {},
      }),
      usePromise: () => ({ isLoading: false, revalidate() {} }),
      ...mocks["@raycast/utils"],
    },
  });
  const View = load(file)[exportName];
  const primitives = new Set(Object.values(ui));
  for (const module of Object.values(mocks)) {
    for (const value of Object.values(module)) primitives.add(value);
  }
  function renderChildren(node: MockValue): MockValue {
    if (Array.isArray(node)) return node.map(renderChildren);
    if (!node || typeof node !== "object") return node;
    if (typeof node.type === "function" && !primitives.has(node.type)) return renderChildren(node.type(node.props));
    return {
      ...node,
      props: {
        ...node.props,
        children: renderChildren(node.props?.children),
        actions: renderChildren(node.props?.actions),
      },
    };
  }
  return {
    ui,
    render: (): TestNode => {
      cursor = 0;
      layoutEffects = [];
      const tree = renderChildren(View(props));
      for (const effect of layoutEffects) effect();
      return tree;
    },
    unmount() {
      effectCleanups.forEach((cleanup) => cleanup());
      effectCleanups.clear();
    },
  };
}

export { renderer, findAll };
