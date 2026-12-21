import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import createLoader from "./load-ts.ts";
import type { MockValue } from "./load-ts.ts";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const empty = { windows: [], applications: [] };

function fixture(timeout = 10_000) {
  const children: MockValue[] = [];
  const spawned: unknown[] = [];
  const applescript = { OSA_TIMEOUT_MS: timeout };
  const load = createLoader({
    "./applescript": applescript,
    "./helpers/applescript": applescript,
    "swift:../../swift/app-hopper-native": { helperExecutablePath: async () => "/built/app-hopper-native" },
    "node:child_process": {
      spawn: (binary, args) => {
        const child: MockValue = new EventEmitter();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.stdin = new PassThrough();
        child.requests = [];
        child.stdin.on("data", (chunk: Buffer) => child.requests.push(JSON.parse(chunk.toString())));
        child.reply = (value: unknown) => child.stdout.write(JSON.stringify(value) + "\n");
        child.kill = () => {
          child.killed = true;
          child.emit("exit");
        };
        children.push(child);
        spawned.push([binary, args]);
        return child;
      },
    },
  });
  return { children, spawned, load };
}

test("desktop scans and Accessibility batches reuse one helper process, and a helper failure is only a reply", async () => {
  const { children, spawned, load } = fixture();
  const { queryDesktopSnapshot, queryAXWindowsBatch } = load("src/windows.ts");
  const window = { id: 10, pid: 20, app: "Editor", title: "Notes", space: 1, frame: { x: 0, y: 0, w: 800, h: 600 } };
  const application = { pid: 20, localizedName: "Editor", isHidden: false };

  const snapshot = queryDesktopSnapshot();
  await tick();
  assert.deepEqual(spawned, [["/built/app-hopper-native", ["runHelper", '"macos-session"', "[]"]]]);
  assert.deepEqual(children[0].requests, [["desktop"]]);
  children[0].reply({ windows: [window], applications: [application, { pid: 0, localizedName: "Invalid" }] });
  assert.deepEqual(await snapshot, { windows: [window], applications: [application] });

  const batch = queryAXWindowsBatch([20, 30, 20]);
  await tick();
  assert.deepEqual(children[0].requests.at(-1), ["ax-windows", "20", "30"]);
  children[0].reply({ 20: [{ index: 1, subrole: "AXStandardWindow", title: "Notes", isMinimized: false }], 30: null });
  assert.deepEqual(await batch, {
    20: [{ pid: 20, index: 1, subrole: "AXStandardWindow", title: "Notes", isMinimized: false }],
    30: null,
  });

  const denied = queryAXWindowsBatch([20]);
  await tick();
  children[0].reply({ error: "Accessibility permission is required to read windows.", code: 1 });
  await assert.rejects(denied, /Accessibility permission is required/);
  const afterFailure = queryDesktopSnapshot();
  await tick();
  children[0].reply(empty);
  assert.deepEqual(await afterFailure, empty);
  assert.equal(children.length, 1, "A failed request must not restart the helper and lose its connections");
});

test("cancelling a running scan ends its process, and the request waiting behind it goes to a new one at once", async () => {
  const { children, load } = fixture();
  const { runDesktopSession } = load("src/helpers/desktop-session.ts");
  const previousLoad = new AbortController();
  const cancelledScan = runDesktopSession(["desktop"], previousLoad.signal);
  await tick();
  const cancelledBatch = runDesktopSession(["ax-windows", "20"], previousLoad.signal);
  const refresh = runDesktopSession(["desktop"]);
  await tick();
  assert.deepEqual(children[0].requests, [["desktop"]], "The helper answers one request at a time");

  previousLoad.abort();
  await Promise.all([
    assert.rejects(cancelledScan, { name: "AbortError" }),
    assert.rejects(cancelledBatch, { name: "AbortError" }),
  ]);
  await tick();
  assert.equal(
    children[0].killed,
    true,
    "The helper cannot abandon a scan, so a slow one must not hold up the refresh",
  );
  assert.equal(children.length, 2, "The cancelled batch must not start a process of its own");
  assert.deepEqual(children[1].requests, [["desktop"]], "The cancelled batch is never sent");

  // The replaced process can still write and exit. Neither belongs to the new one.
  children[0].reply({ windows: ["stale"], applications: [] });
  children[0].emit("exit");
  await tick();
  children[1].reply({ windows: ["fresh"], applications: [] });
  assert.deepEqual(JSON.parse(await refresh).windows, ["fresh"], "A refresh must not receive the cancelled scan");

  const batch = runDesktopSession(["ax-windows", "20"]);
  await tick();
  children[1].reply({ 20: null });
  assert.deepEqual(JSON.parse(await batch), { 20: null });
  assert.equal(children.length, 2, "The new process is kept for later requests");
  await assert.rejects(runDesktopSession(["desktop"], previousLoad.signal), { name: "AbortError" });
  assert.equal(children[1].requests.length, 2);
});

test("cancelling a waiting request leaves the running scan alone, and a cancelled scan with nothing waiting starts no process", async () => {
  const { children, load } = fixture();
  const { runDesktopSession } = load("src/helpers/desktop-session.ts");
  const waiting = new AbortController();
  const scan = runDesktopSession(["desktop"]);
  await tick();
  const cancelledBatch = runDesktopSession(["ax-windows", "20"], waiting.signal);
  await tick();
  waiting.abort();
  await assert.rejects(cancelledBatch, { name: "AbortError" });
  children[0].reply(empty);
  assert.deepEqual(JSON.parse(await scan), empty);
  await tick();
  assert.equal(children[0].killed, undefined, "Only a request that is running costs the helper its connections");
  assert.deepEqual(children[0].requests, [["desktop"]]);

  const closing = new AbortController();
  const abandoned = runDesktopSession(["desktop"], closing.signal);
  await tick();
  closing.abort();
  await assert.rejects(abandoned, { name: "AbortError" });
  await tick();
  assert.equal(children[0].killed, true);
  assert.equal(children.length, 1, "A command that is closing must not start another helper");

  const later = runDesktopSession(["desktop"]);
  await tick();
  assert.equal(children.length, 2);
  children[1].reply(empty);
  assert.deepEqual(JSON.parse(await later), empty);
});

test("a stopped, silent or misbehaving helper fails its requests and the next scan starts a new process", async () => {
  const { children, load } = fixture(20);
  const { runDesktopSession } = load("src/helpers/desktop-session.ts");

  const interrupted = runDesktopSession(["desktop"]);
  const queued = runDesktopSession(["ax-windows", "20"]);
  await tick();
  children[0].emit("exit");
  await Promise.all([assert.rejects(interrupted, /helper stopped/), assert.rejects(queued, /helper stopped/)]);

  await assert.rejects(runDesktopSession(["desktop"]), /helper timed out/);
  assert.equal(children.length, 2);
  assert.equal(children[1].killed, true, "A helper that stops answering must not keep running");

  const noisy = runDesktopSession(["desktop"]);
  await tick();
  children[2].stdout.write(`${JSON.stringify(empty)}\n${JSON.stringify(empty)}\n`);
  await assert.rejects(noisy, /Invalid desktop helper response/);
  assert.equal(children[2].killed, true, "Replies can no longer be matched to requests");

  const recovered = runDesktopSession(["desktop"]);
  await tick();
  children[3].reply(empty);
  assert.deepEqual(JSON.parse(await recovered), empty);
  assert.equal(children.length, 4);
});
