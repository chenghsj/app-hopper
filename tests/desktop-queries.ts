import type { WindowDataQueries } from "../src/window-data";

// Supply the full production query set. Tests only change replies and timing.
export const desktopQueries: WindowDataQueries = {
  queryDesktopSnapshot: async () => ({ windows: [], applications: [] }),
  getRunningApplications: async () => [],
  getRunningApplicationMetadata: async () => ({}),
  getApplicationOrder: async () => [],
  getBrowserWindows: async () => [],
  queryAXWindowsBatch: async (pids) => Object.fromEntries(pids.map((pid) => [pid, []])),
};
