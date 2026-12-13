import assert from "node:assert/strict";
import test from "node:test";
import { applicationResults, initialSelection, type Selection } from "../src/application-selection";
import { buildAppWindowEvidenceMap } from "../src/app-window-evidence";
import { searchApplications } from "../src/search-results";
import type { AppListOrder } from "../src/app-groups";
import type { useApplicationSearch } from "../src/use-application-search";
import type { AppGroup } from "../src/windows";
import createLoader, { type MockValue } from "./load-ts.ts";

type SearchOptions = Parameters<typeof useApplicationSearch>[0];
type SearchView = ReturnType<typeof useApplicationSearch>;

function app(pid: number, name: string, space = 1): AppGroup {
  return {
    id: `pid:${pid}`,
    name,
    pids: [pid],
    windows: [{ id: pid * 10, pid, app: name, title: `${name} window`, space, frame: { x: 0, y: 0, w: 600, h: 400 } }],
  };
}

function searchHarness(apps: AppGroup[], order: AppListOrder = "recent") {
  let cursor = 0;
  let effects: (() => void)[] = [];
  const state: MockValue[] = [];
  const saved: { key: string; value: AppListOrder }[] = [];
  let searches = 0;
  let evidenceCalls = 0;
  let indexBuilds = 0;
  const evidenceModule = createLoader({})("src/app-window-evidence.ts");
  const searchModule = createLoader({})("src/search-results.ts");
  const useState = (initial: MockValue) => {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
    return [
      state[index],
      (next: MockValue) => {
        state[index] = typeof next === "function" ? next(state[index]) : next;
      },
    ];
  };
  const useMemo = (fn: () => MockValue, dependencies: MockValue[]) => {
    const index = cursor++;
    const previous = state[index];
    if (!previous || dependencies.some((value, i) => !Object.is(value, previous.dependencies[i]))) {
      state[index] = { dependencies, value: fn() };
    }
    return state[index].value;
  };
  const load = createLoader({
    react: {
      useState,
      useMemo,
      useCallback: (fn, dependencies) => useMemo(() => fn, dependencies),
      useLayoutEffect: (effect) => effects.push(effect),
    },
    "./app-window-evidence": {
      ...evidenceModule,
      buildAppWindowEvidenceMap: (...args) => {
        evidenceCalls++;
        return evidenceModule.buildAppWindowEvidenceMap(...args);
      },
    },
    "./search-results": {
      ...searchModule,
      createApplicationSearchIndex: (...args) => {
        indexBuilds++;
        return searchModule.createApplicationSearchIndex(...args);
      },
      searchApplications: (...args) => {
        searches++;
        return searchModule.searchApplications(...args);
      },
    },
    "@raycast/utils": {
      useCachedState: (key: string) => {
        const [value, setValue] = useState(order);
        return [
          value,
          (next: AppListOrder) => {
            saved.push({ key, value: next });
            setValue(next);
          },
        ];
      },
    },
  });
  const useSearch = load("src/use-application-search.ts").useApplicationSearch as typeof useApplicationSearch;
  let refreshes = 0;
  const options: SearchOptions = {
    apps,
    data: { browserTabs: {}, browserCounts: {}, axWindowsByPid: {} },
    onRefresh: () => {
      refreshes++;
    },
  };
  return {
    options,
    saved,
    get evidenceCalls() {
      return evidenceCalls;
    },
    get indexBuilds() {
      return indexBuilds;
    },
    get searches() {
      return searches;
    },
    get refreshes() {
      return refreshes;
    },
    render() {
      cursor = 0;
      effects = [];
      const view = useSearch(options);
      for (const effect of effects) effect();
      return view;
    },
  };
}

const rows = (view: SearchView) => view.groups.flatMap((group) => group.items);
const titles = (view: SearchView) =>
  rows(view).map((item) => {
    if (item.kind === "app") return item.app.name;
    if (item.kind === "tab") return item.tab.title;
    return item.window.title;
  });

test("application search owns typing, enrichment, live targets, disappearance and refresh as one interaction", () => {
  const hook = searchHarness([app(1, "Safari")], "name");
  const original = { id: "10:ax:one", title: "Reference", url: "https://github.com/one" };
  const fresh = { id: "10:ax:two", title: "GitHub docs", url: "https://example.com" };
  const browserWindow = { id: "10", title: "Work", tabs: [original] };
  hook.options.data.browserTabs = { safari: [browserWindow] };

  hook.render().listProps.onSearchTextChange("github");
  // Enrichment can arrive between typing and the next render, before a selection event.
  hook.options.data.browserTabs = { safari: [{ ...browserWindow, tabs: [fresh, original] }] };
  const enriched = hook.render();
  assert.deepEqual(titles(enriched), ["GitHub docs", "Reference"]);
  assert.equal(enriched.hasQuery, true);
  assert.equal(enriched.hasResults, true);
  const selectedId = rows(enriched).find((row) => row.kind === "tab" && row.tab.id === original.id)!.id;
  enriched.listProps.onSelectionChange(selectedId);

  const latest = { ...original, title: "Renamed reference", url: "https://example.org" };
  const later = { id: "10:ax:three", title: "GitHub", url: "https://example.net" };
  hook.options.data.browserTabs = { safari: [{ ...browserWindow, tabs: [later, fresh, latest] }] };
  const updated = hook.render();
  assert.deepEqual(titles(updated), ["GitHub", "GitHub docs", "Renamed reference"]);
  assert.equal(updated.listProps.selectedItemId, selectedId);
  const target = rows(updated).find((row) => row.id === selectedId)!;
  assert.equal(target.kind, "tab");
  if (target.kind !== "tab") assert.fail("expected the original tab target");
  assert.equal(target.tab, latest, "held rows use the exact live target even when it no longer matches the query");

  hook.options.data.browserTabs = { safari: [{ ...browserWindow, tabs: [later, fresh] }] };
  const missing = hook.render();
  assert.deepEqual(titles(missing), ["GitHub", "GitHub docs"]);
  assert.equal(missing.listProps.selectedItemId, undefined);
  missing.refresh();
  const refreshed = hook.render();
  assert.equal(hook.refreshes, 1);
  assert.equal(refreshed.listProps.searchText, "github");
  assert.equal(refreshed.listProps.selectedItemId, undefined);
  assert.deepEqual(titles(refreshed), ["GitHub", "GitHub docs"]);
  refreshed.listProps.onSearchTextChange("");
  const browsing = hook.render();
  assert.equal(browsing.hasQuery, false);
  assert.equal(browsing.arrangement.value, "name");
  assert.deepEqual(titles(browsing), ["Safari"]);
  assert.deepEqual(hook.saved, [], "typing, selection and refresh do not overwrite the saved arrangement");
});

test("a cached selection transfers once, follows a renamed live tab, then stays cleared after it closes", () => {
  const apps = [app(1, "Zen")];
  const page = { title: "Dashboard", url: "https://example.org/", workspaceId: "work", workspace: "Work" };
  function observe(id?: string, title = page.title) {
    const tabs = id ? [{ ...page, id, title }] : [];
    const data = {
      isFromCache: id === "cached",
      browserTabs: { zen: [{ id: "10", title: "Zen", tabs }] },
      browserCounts: {},
      axWindowsByPid: {},
    };
    const matches = searchApplications(apps, "dashboard", data.browserTabs, {});
    const observation = { apps, data, evidence: buildAppWindowEvidenceMap(apps, data) };
    return (selected: Selection = initialSelection(data)) => applicationResults(selected, observation, { matches });
  }
  const cached = observe("cached")();
  const live = observe("live")({ ...cached, target: cached.groups[0].items[0] });
  assert.equal(live.target?.id, "tab:zen:10:live");
  const renamed = observe("live", "Report")(live);
  assert.equal(renamed.target?.id, live.target?.id);
  assert.equal(renamed.target?.kind === "tab" && renamed.target.tab.title, "Report");
  const closed = observe()(renamed);
  assert.equal(closed.target, undefined);
  const reopened = observe("lookalike")(closed);
  assert.equal(reopened.groups[0].items[0].id, "tab:zen:10:lookalike");
  assert.equal(reopened.target, undefined);
});

test("replacement tab handles must identify the selected browser Space", () => {
  const work = { workspace: "Work", workspaceId: "work" };
  const personal = { workspace: "Personal", workspaceId: "personal" };
  type Space = { workspace?: string; workspaceId?: string };
  function refresh(previous: Space, ...current: Space[]) {
    const hook = searchHarness([app(1, "Zen")]);
    const page = { title: "Dashboard", url: "https://example.org/" };
    const window = { id: "10", title: "Zen", tabs: [{ ...page, ...previous, id: "old" }] };
    hook.options.data.isFromCache = true;
    hook.options.data.browserTabs = { zen: [window] };
    hook.render().listProps.onSearchTextChange("dashboard");
    const initial = hook.render();
    initial.listProps.onSelectionChange(rows(initial)[0].id);
    const tabs = current.map((space, index) => ({ ...page, ...space, id: `fresh-${index}` }));
    hook.options.data.isFromCache = false;
    hook.options.data.browserTabs = { zen: [{ ...window, tabs }] };
    return hook.render().listProps.selectedItemId;
  }
  assert.equal(refresh(work, personal), undefined);
  assert.equal(refresh(work, { ...personal, workspace: "Work" }), undefined);
  assert.equal(refresh({ workspace: "Work" }, { workspace: "Personal" }), undefined);
  assert.equal(refresh(work, {}), undefined);
  assert.equal(refresh(work, personal, work), "tab:zen:10:fresh-1");
  assert.equal(refresh(work, { ...work, workspace: "Renamed" }), "tab:zen:10:fresh-0");
  assert.equal(refresh({ workspace: "Work" }, work), "tab:zen:10:fresh-0");
  assert.equal(refresh({ workspace: "Work" }, work, { ...work, workspaceId: "other" }), undefined);
  assert.equal(refresh(work, work, work), undefined);
});

test("a vanished tab never transfers selection across live IDs, ambiguous matches or missing URLs", () => {
  const page = { title: "Inbox", url: "https://example.org/" };
  const other = { ...page, id: "10:ax:other" };
  function refresh(cached: boolean, oldUrl: string, duplicateBefore: boolean, duplicateAfter: boolean) {
    const hook = searchHarness([app(1, "Safari")]);
    const old = { ...page, url: oldUrl, id: "10:ax:old" };
    const fresh = { ...page, id: "10:ax:fresh" };
    const window = { id: "10", title: "Mail", tabs: duplicateBefore ? [old, other] : [old] };
    hook.options.data.isFromCache = cached;
    hook.options.data.browserTabs = { safari: [window] };
    hook.render().listProps.onSearchTextChange("inbox");
    hook.render().listProps.onSelectionChange("tab:safari:10:10:ax:old");
    hook.options.data.isFromCache = false;
    hook.options.data.browserTabs = { safari: [{ ...window, tabs: duplicateAfter ? [other, fresh] : [fresh] }] };
    return hook.render().listProps.selectedItemId;
  }
  assert.equal(refresh(false, page.url, false, false), undefined);
  assert.equal(refresh(false, page.url, true, true), undefined);
  assert.equal(refresh(true, "", false, false), undefined);
  assert.equal(refresh(true, page.url, true, true), undefined);
  assert.equal(refresh(true, page.url, true, false), undefined);
  assert.equal(refresh(true, page.url, false, false), "tab:safari:10:10:ax:fresh");
});

test("typing computes search once and new observations invalidate the reused result", () => {
  const hook = searchHarness([app(1, "Safari")]);
  const tab = { id: "10:ax:one", title: "Docs", url: "https://example.com/docs" };
  hook.options.data.browserTabs = { safari: [{ id: "10", title: "Work", tabs: [tab] }] };
  hook.render().listProps.onSearchTextChange("docs");
  assert.deepEqual(titles(hook.render()), ["Docs"]);
  assert.equal(hook.searches, 1, "Input handling and rendering share the same computed search");
  hook.render();
  assert.equal(hook.searches, 1);
  hook.options.data.browserTabs = { safari: [{ id: "10", title: "Work", tabs: [{ ...tab, title: "Fresh docs" }] }] };
  assert.deepEqual(titles(hook.render()), ["Fresh docs"]);
  assert.equal(hook.searches, 2, "Incoming observations must recompute the same query");
  hook.render().listProps.onSearchTextChange("missing");
  assert.deepEqual(titles(hook.render()), []);
  assert.equal(hook.searches, 3);
});

test("application search holds Space sections on selection and resets them when arrangement changes", () => {
  const notes = app(1, "Notes", 1);
  const editor = app(2, "Editor", 2);
  const hook = searchHarness([notes, editor], "space");
  const initial = hook.render();
  initial.listProps.onSelectionChange(notes.id);
  hook.options.apps = [{ ...notes, windows: [{ ...notes.windows[0], space: 3 }] }, editor];
  const held = hook.render();
  assert.deepEqual(
    held.groups.map((group) => group.title),
    ["Space 1", "Space 2"],
  );
  assert.equal(held.listProps.selectedItemId, notes.id);
  held.arrangement.onChange("space");
  const regrouped = hook.render();
  assert.deepEqual(
    regrouped.groups.map((group) => group.title),
    ["Space 2", "Space 3"],
  );
  assert.equal(regrouped.listProps.selectedItemId, undefined);
  assert.deepEqual(hook.saved, [{ key: "app-list-order", value: "space" }]);
  assert.equal(hook.refreshes, 0, "changing arrangement must not start another native query");
});

test("application search follows incoming app order until interaction and clears vanished rows on a new query", () => {
  const notes = app(1, "Notes");
  const editor = app(2, "Editor");
  const hook = searchHarness([notes, editor]);
  assert.deepEqual(titles(hook.render()), ["Notes", "Editor"]);
  hook.options.apps = [editor, notes];
  const reordered = hook.render();
  assert.deepEqual(titles(reordered), ["Editor", "Notes"]);
  reordered.listProps.onSelectionChange(editor.id);
  hook.options.apps = [notes];
  const vanished = hook.render();
  assert.deepEqual(titles(vanished), ["Notes"]);
  assert.equal(vanished.listProps.selectedItemId, undefined);
  hook.render().listProps.onSearchTextChange("missing");
  const empty = hook.render();
  assert.deepEqual(empty.groups, []);
  assert.equal(empty.hasQuery, true);
  assert.equal(empty.hasResults, false);
  assert.equal(empty.listProps.selectedItemId, undefined);
  empty.listProps.onSearchTextChange("  ");
  const browsing = hook.render();
  assert.equal(browsing.hasQuery, false);
  assert.deepEqual(titles(browsing), ["Notes"]);
});

test("changing arrangement during search keeps the query and applies grouping when cleared", () => {
  const hook = searchHarness([app(1, "Safari", 2), app(2, "Notes", 1)]);
  hook.render().listProps.onSearchTextChange("safari");
  const searching = hook.render();
  assert.deepEqual(titles(searching), ["Safari", "Safari window"]);
  searching.arrangement.onChange("space");
  const changed = hook.render();
  assert.equal(changed.listProps.searchText, "safari");
  assert.deepEqual(titles(changed), ["Safari", "Safari window"]);
  assert.equal(hook.refreshes, 0);
  changed.listProps.onSearchTextChange("");
  const browsing = hook.render();
  assert.equal(browsing.arrangement.value, "space");
  assert.deepEqual(
    browsing.groups.map((group) => group.title),
    ["Space 1", "Space 2"],
  );
  assert.deepEqual(titles(browsing), ["Notes", "Safari"]);
  assert.deepEqual(hook.saved, [{ key: "app-list-order", value: "space" }]);
});

test("typing across queries reuses precomputed window evidence and search index until observations change", () => {
  const hook = searchHarness([app(1, "Safari"), app(2, "Notes")]);
  hook.options.data.browserTabs = {
    safari: [{ id: "10", title: "Work", tabs: [{ id: "10:ax:1", title: "GitHub Docs", url: "https://github.com" }] }],
  };
  hook.options.data.browserCounts = { safari: { windows: 1, tabs: 1 } };
  let view = hook.render();
  assert.equal(hook.evidenceCalls, 1);
  assert.equal(hook.indexBuilds, 1);
  for (const query of ["g", "gi", "git", "github"]) {
    view.listProps.onSearchTextChange(query);
    view = hook.render();
  }
  assert.deepEqual(titles(view), ["GitHub Docs"]);
  assert.equal(hook.evidenceCalls, 1, "Keystrokes must not rebuild app window evidence");
  assert.equal(hook.indexBuilds, 1, "Keystrokes must not re-normalize target fields");
});
