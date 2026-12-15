import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { reviveAfterFailedSwitch, switchLocalEnvironment } from "./environment-switch.mjs";
import { forgetDetail } from "./org-join.mjs";
import { createServerSupervisor } from "./server-supervisor.mjs";

const require = createRequire(import.meta.url);
const env = require("./environments.cjs");
const MAIN_SOURCE = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
// vm realms have their own Object/Array prototypes: bring results home before strict-comparing.
const plain = (value) => (value === undefined || value === null ? value : Array.isArray(value) ? value.map(plain) : typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)])) : value);

test("main retires an unavailable window only after recovery navigation succeeds", () => {
  const source = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  // a window, or Personal's page in its own view (page-contexts.mjs)
  assert.match(source, /void target\.loadURL\(`http:\/\/127\.0\.0\.1:\$\{SERVER_PORT\}`\)\.then\(\(\) => \{\s*serverUnavailableWindows\.delete\(target\);/);
  assert.doesNotMatch(source, /serverUnavailableWindows\.delete\(target\);\s*void target\.loadURL/);
});

function fixture(t, options = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = [];
  const children = [];
  let clock = 0;
  const spawn = () => {
    const proc = new EventEmitter();
    children.push(proc);
    supervisor.watch(proc);
    return proc;
  };
  const supervisor = createServerSupervisor({
    restart: async () => ({ proc: spawn() }),
    stop: async (proc) => { events.push(["stop", proc]); proc?.emit("exit", 0); return true; },
    onReady: (proc) => events.push(["ready", proc]),
    onUnavailable: () => events.push(["unavailable"]),
    onExhausted: () => events.push(["exhausted"]),
    retryDelaysMs: [10, 20, 40],
    stableUptimeMs: 100,
    now: () => clock,
    ...options,
  });
  const tick = async (ms) => {
    clock += ms;
    t.mock.timers.tick(ms);
    await Promise.resolve();
  };
  return { supervisor, spawn, children, events, tick };
}

test("crash clears readiness immediately, backs off, and exhausts a bounded budget", async (t) => {
  const f = fixture(t);
  const first = f.spawn();
  f.supervisor.ready(first);
  first.emit("exit", 1);
  assert.equal(f.events.at(-1)[0], "unavailable");
  assert.equal(f.supervisor.isCurrent(first), false);
  for (const delay of [10, 20, 40]) {
    const count = f.children.length;
    await f.tick(delay - 1);
    assert.equal(f.children.length, count);
    await f.tick(1);
    assert.equal(f.children.length, count + 1);
    const replacement = f.children.at(-1);
    assert.deepEqual(f.events.at(-1), ["ready", replacement]);
    first.emit("exit", 9);
    assert.equal(f.supervisor.isCurrent(replacement), true, "an old exit cannot invalidate a new child");
    replacement.emit("exit", 1);
  }
  assert.deepEqual(f.events.at(-1), ["exhausted"]);
  await f.tick(1000);
  assert.equal(f.children.length, 4);
});

test("only a stable ready uptime resets the recovery budget", async (t) => {
  const f = fixture(t);
  f.supervisor.ready(f.spawn());
  f.children.at(-1).emit("exit", 1);
  await f.tick(10);
  await f.tick(100);
  f.children.at(-1).emit("exit", 1);
  await f.tick(10);
  assert.equal(f.children.length, 3, "stable child reset backoff to its first delay");
  f.children.at(-1).emit("exit", 1);
  await f.tick(10);
  assert.equal(f.children.length, 3, "an unstable child must not reset backoff");
  await f.tick(10);
  assert.equal(f.children.length, 4);
  await f.supervisor.shutdown();
});

test("quit cancels a queued retry and cannot be undone by a stale ready result", async (t) => {
  const f = fixture(t);
  const first = f.spawn();
  f.supervisor.ready(first);
  first.emit("exit", 1);
  await f.supervisor.shutdown();
  await f.tick(1000);
  assert.equal(f.children.length, 1);
  assert.equal(f.supervisor.ready(first), false);
  assert.throws(() => f.supervisor.watch(new EventEmitter()), /Cannot replace/);
});

test("quit reaps a replacement whose health probe is pending", async (t) => {
  let finishBoot;
  let replacement;
  const f = fixture(t, {
    restart: () => {
      replacement = f.spawn();
      return new Promise((resolve) => { finishBoot = resolve; });
    },
  });
  f.supervisor.ready(f.spawn());
  f.children[0].emit("exit", 1);
  await f.tick(10);
  assert.equal(f.supervisor.isCurrent(replacement), true);
  await f.supervisor.shutdown();
  finishBoot({ proc: replacement });
  await f.tick(1000);
  assert.ok(f.events.some(([event, proc]) => event === "stop" && proc === replacement));
  assert.equal(f.events.filter(([event]) => event === "ready").length, 1);
  assert.equal(f.children.length, 2);
});

test("failed probes retry once per budget entry; an unreaped child never gets a sibling", async (t) => {
  const f = fixture(t, {
    restart: async () => {
      const proc = f.spawn();
      if (f.children.length < 3) { proc.emit("exit", 1); return { proc: null }; }
      return { proc: null, abort: true };
    },
  });
  const first = f.spawn();
  assert.throws(() => f.spawn(), /Cannot replace/);
  f.children.pop();
  f.supervisor.ready(first);
  first.emit("exit", 1);
  await f.tick(10);
  await f.tick(20);
  assert.equal(f.children.length, 3);
  assert.deepEqual(f.events.at(-1), ["exhausted"]);
  await f.tick(1000);
  assert.equal(f.children.length, 3);
  await f.supervisor.shutdown();
});

// #6833: after an update the boot often outlives the probe. The restart still
// owns that child (pending). Reporting it stopped, or forking a sibling onto
// the same port, is the dialog the person sees while the server later answers.
test("a slow boot that still owns its child is not reported stopped and is adopted when it answers (#6833)", async (t) => {
  const f = fixture(t, {
    restart: async () => {
      f.spawn();
      return { proc: null, abort: true, pending: true };
    },
  });
  const first = f.spawn();
  f.supervisor.ready(first);
  first.emit("exit", 1);
  await f.tick(10);
  assert.equal(f.children.length, 2);
  assert.equal(f.events.some(([event]) => event === "exhausted"), false, "a living child is not a stopped server");
  await f.tick(1000);
  assert.equal(f.children.length, 2, "no sibling while that child lives");
  const held = f.children[1];
  assert.equal(f.supervisor.ready(held), true);
  assert.deepEqual(f.events.at(-1), ["ready", held]);
  assert.equal(f.events.filter(([event]) => event === "ready").length, 2, "adopting the same child must not run startup twice");
  assert.equal(f.supervisor.ready(held), true);
  assert.equal(f.events.filter(([event]) => event === "ready").length, 2);
  await f.supervisor.shutdown();
});

test("a slow child that then exits resumes the remaining recovery budget (#6833)", async (t) => {
  const f = fixture(t, {
    restart: async () => {
      const proc = f.spawn();
      if (f.children.length === 2) return { proc: null, abort: true, pending: true };
      return { proc };
    },
  });
  const first = f.spawn();
  f.supervisor.ready(first);
  first.emit("exit", 1);
  await f.tick(10);
  assert.equal(f.events.some(([event]) => event === "exhausted"), false);
  f.children[1].emit("exit", 1);
  await f.tick(20);
  assert.equal(f.children.length, 3, "the next budget entry still runs after the slow child exits");
  assert.deepEqual(f.events.at(-1), ["ready", f.children[2]]);
  await f.supervisor.shutdown();
});

test("giving up on a child that never answers reports the server stopped once and does not fork (#6833)", async (t) => {
  const f = fixture(t, {
    restart: async () => {
      f.spawn();
      return { proc: null, abort: true, pending: true };
    },
  });
  const first = f.spawn();
  f.supervisor.ready(first);
  first.emit("exit", 1);
  await f.tick(10);
  assert.equal(f.supervisor.giveUp(), true);
  assert.deepEqual(f.events.at(-1), ["exhausted"]);
  f.children[1].emit("exit", 1);
  await f.tick(1000);
  assert.equal(f.children.length, 2, "an exhausted hold does not start another child");
  assert.equal(f.events.filter(([event]) => event === "exhausted").length, 1);
  assert.equal(f.supervisor.giveUp(), false);
  await f.supervisor.shutdown();
});

// #6833: a kept slow child must never look dead to the next caller while it
// lives, and nothing may fork a sibling onto the port it holds.
test("a kept slow child is pending for the next caller until it is adopted or exits (#6833)", async (t) => {
  const f = fixture(t, {
    restart: async () => {
      const proc = f.spawn();
      f.supervisor.holdPending(proc);
      return { proc: null, abort: true, pending: true };
    },
  });
  const first = f.spawn();
  f.supervisor.ready(first);
  first.emit("exit", 1);
  await f.tick(10);
  const held = f.children[1];
  assert.equal(f.supervisor.pendingChild(), held, "the kept child is pending while it lives");
  // Adoption spends the pending claim: no caller reads it as dead any more.
  assert.equal(f.supervisor.ready(held), true);
  assert.equal(f.supervisor.pendingChild(), null);
  await f.supervisor.shutdown();
});

test("a kept child that exits stops being pending, and a late adoption of it fails (#6833)", async (t) => {
  const f = fixture(t);
  const held = f.spawn();
  assert.equal(f.supervisor.holdPending(held), true);
  assert.equal(f.supervisor.holdPending(held), false, "one pending child claims once");
  assert.equal(f.supervisor.pendingChild(), held);
  held.emit("exit", 1);
  assert.equal(f.supervisor.pendingChild(), null, "a dead pending child is not pending");
  assert.equal(f.supervisor.ready(held), false, "the child is gone: it cannot be adopted");
  assert.equal(f.children.length, 1, "nothing forks behind a pending child");
});

test("a switch claims the kept slow child before stopping it, so the start's adoption cannot (#6833)", async (t) => {
  const f = fixture(t);
  const held = f.spawn();
  f.supervisor.holdPending(held);
  assert.equal(f.supervisor.claimPending(held), true);
  assert.equal(f.supervisor.claimPending(held), false, "a second switch does not claim the same child");
  assert.equal(f.supervisor.pendingChild(), null);
  await f.supervisor.shutdown();
});

test("a child that dies during initial startup is not also scheduled for runtime recovery", async (t) => {
  const f = fixture(t);
  const child = f.spawn();
  child.emit("exit", 1);
  assert.equal(f.supervisor.ready(child), false);
  await f.tick(1000);
  assert.equal(f.children.length, 1);
});

test("a pause publishes the outage but schedules no restart; resume re-arms later exits", async (t) => {
  const f = fixture(t);
  const first = f.spawn();
  f.supervisor.ready(first);
  f.supervisor.pause();
  first.emit("exit", 1);
  assert.deepEqual(f.events.at(-1), ["unavailable"], "a paused outage still publishes");
  await f.tick(1000);
  assert.equal(f.children.length, 1, "an exit during pause must not fork a replacement");
  const second = f.spawn();
  f.supervisor.ready(second);
  f.supervisor.resume();
  second.emit("exit", 1);
  await f.tick(10);
  assert.equal(f.children.length, 3, "resume re-arms recovery for a later crash");
  await f.supervisor.shutdown();
});

test("pause cancels an already-queued restart and resume does not resurrect it", async (t) => {
  const f = fixture(t);
  const first = f.spawn();
  f.supervisor.ready(first);
  first.emit("exit", 1);
  f.supervisor.pause();
  await f.tick(1000);
  assert.equal(f.children.length, 1, "pause must drop the queued restart");
  f.supervisor.resume();
  await f.tick(1000);
  assert.equal(f.children.length, 1, "resume must not revive the cancelled restart");
  await f.supervisor.shutdown();
});

test("local switching in main rejects dev mode and overlaps, and adopts the rollback child", () => {
  const source = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  const start = source.indexOf("async function switchLocalEnvironmentTo(");
  const body = source.slice(start, source.indexOf("\nasync function switchEnvironment", start));
  assert.ok(start > 0 && body.length > 0, "the switch helper exists");
  assert.match(body, /if \(!app\.isPackaged\) return \{ ok: false, error: "dev" \};/);
  assert.match(body, /if \(localSwitchInFlight\) return \{ ok: false, error: "busy" \};/);
  assert.match(body, /if \(restored\.proc\) serverSupervisor\.ready\(restored\.proc\);/);
  const busyCheck = body.indexOf('if (localSwitchInFlight)');
  const flagSet = body.indexOf("localSwitchInFlight = true;");
  const pause = body.indexOf("serverSupervisor.pause();");
  assert.ok(busyCheck < flagSet && flagSet < pause, "a rejected switch must not pause the supervisor");
  // The delayed rollback now has its own nested finally. Inspect the
  // outer switch cleanup so the same ordering assertions cover it.
  const finallyBlock = body.slice(body.indexOf("} finally {"));
  assert.ok(finallyBlock.includes("serverSupervisor.resume();"));
  // The flag stays set through the safety-net revive, so a second switch cannot race it for the previous folder's lease.
  assert.ok(finallyBlock.indexOf("serverSupervisor.resume();") < finallyBlock.indexOf("reviveAfterFailedSwitch("));
  assert.ok(finallyBlock.indexOf("reviveAfterFailedSwitch(") < finallyBlock.indexOf("localSwitchInFlight = false;"));
  assert.match(source, /function createLocalEnvironment\(name, dataDir\) \{\s*if \(!app\.isPackaged\) return \{ ok: false, error: "dev", state: environmentsState \};/);
});

test("repeated quit requests join the exact same child cleanup", async (t) => {
  let finishStop;
  let stops = 0;
  const f = fixture(t, { stop: () => {
    stops += 1;
    return new Promise((resolve) => { finishStop = resolve; });
  } });
  const proc = f.spawn();
  f.supervisor.ready(proc);
  const first = f.supervisor.shutdown();
  assert.equal(f.supervisor.shutdown(), first);
  assert.equal(stops, 1);
  proc.emit("exit", 0);
  finishStop(true);
  assert.equal(await first, true);
  await f.tick(1000);
  assert.equal(f.children.length, 1);
});

const LOCAL_FIXTURE = { id: "l1", kind: "local", name: "Work", dataDir: "/Users/me/.openmausbot-work", missing: false };

function runForget(state) {
  const start = MAIN_SOURCE.indexOf("async function forgetEnvironment(");
  const end = MAIN_SOURCE.indexOf("async function showContextMenu(", start);
  assert.ok(start > 0 && end > start, "the forget helper exists");
  const calls = { dialogs: [], shares: [], persisted: [], navigated: [], rm: [], memoryForgotten: [], dropped: [] };
  const rmOptions = [];
  const ctx = {
    environmentsState: state,
    localSwitchInFlight: false,
    runningDataDir: null,
    dialog: { showMessageBox: async (options) => { calls.dialogs.push(options); return { response: 0 }; } },
    sharingController: () => ({ forget: (entry) => calls.shares.push(entry.id) }),
    orgMemoryCache: () => ({ forgetSource: async (origin) => { calls.memoryForgotten.push(origin); } }),
    persistEnvironments: (next) => { calls.persisted.push(next); context.environmentsState = next; },
    withoutEnvironment: env.withoutEnvironment,
    // Sagax's server mode and organization forget wording
    serverModeEnvironment: env.serverModeEnvironment,
    forgetDetail,
    isOrganizationServer: async () => false,
    leaveServerMode: async () => {},
    navigateMainWindow: (url) => calls.navigated.push(url),
    // each account's page (page-contexts.mjs): a forgotten server's closes
    pageContexts: { drop: (origin) => calls.dropped.push(origin) },
    activeOrigin: () => "http://127.0.0.1:8799",
    fs: {
      promises: { rm: async (dir, options) => { calls.rm.push(dir); rmOptions.push(options); if (ctx.__rmThrows) throw new Error("busy"); } },
      realpathSync: (dir) => dir,
    },
    path,
    AbortSignal,
    remoteMicrophoneRefused: new Set(),
    desktopDataDir: () => "/Users/me/.openmausbot",
    slog: () => {},
    session: { defaultSession: { fetch: async () => ({ ok: true }), clearStorageData: async () => {} } },
  };
  const context = vm.createContext(ctx);
  vm.runInContext(`${MAIN_SOURCE.slice(start, end)}; this.forgetEnvironment = forgetEnvironment;`, context);
  return { calls, context, rmOptions };
}

test("forgetting the ACTIVE local environment is refused with {error:active} and touches nothing", async () => {
  const { calls, context } = runForget({ environments: [LOCAL_FIXTURE], activeId: "l1" });
  assert.deepEqual(plain(await context.forgetEnvironment("l1", true)), { ok: false, error: "active" });
  assert.deepEqual(calls, { dialogs: [], shares: [], persisted: [], navigated: [], rm: [], memoryForgotten: [], dropped: [] });
});

test("forgetting a local environment asks nothing of the user, and a failed purge keeps the entry with {error:purge}", async () => {
  const { calls, context } = runForget({ environments: [LOCAL_FIXTURE], activeId: "local" });
  context.__rmThrows = true;
  assert.deepEqual(plain(await context.forgetEnvironment("l1", true)), { ok: false, error: "purge" });
  assert.equal(calls.dialogs.length, 0, "no remote-worded confirmation for a local entry");
  assert.deepEqual(calls.persisted, [], "a failed purge must not remove the entry from the registry");
});

test("forgetting a local environment with files kept or purged removes it and answers {ok:true}", async () => {
  const keep = runForget({ environments: [LOCAL_FIXTURE], activeId: "local" });
  assert.deepEqual(plain(await keep.context.forgetEnvironment("l1")), { ok: true });
  assert.deepEqual(keep.calls.shares, ["l1"]);
  assert.deepEqual(keep.calls.rm, []);
  assert.deepEqual(plain(keep.calls.persisted[0].environments), []);
  assert.equal(keep.calls.dialogs.length, 0);
  const purged = runForget({ environments: [LOCAL_FIXTURE], activeId: "local" });
  assert.deepEqual(plain(await purged.context.forgetEnvironment("l1", true)), { ok: true });
  // forgetEnvironment hands rm the path.resolve()d dir — drive-prefixed on Windows.
  assert.deepEqual(purged.calls.rm, [path.resolve(LOCAL_FIXTURE.dataDir)]);
  assert.deepEqual(plain(purged.calls.persisted[0].environments), []);
  assert.equal(purged.calls.dialogs.length, 0);
});

test("forgetting a remote environment keeps its sign-out confirmation and answers {ok:true}", async () => {
  const remote = { id: "r1", kind: "remote", name: "Office", origin: "https://box.example", missing: false };
  const { calls, context } = runForget({ environments: [remote], activeId: "r1" });
  assert.deepEqual(plain(await context.forgetEnvironment("r1")), { ok: true });
  assert.equal(calls.dialogs.length, 1, "the remote dialog stays");
  assert.match(calls.dialogs[0].detail, /signs out of that server/);
  assert.deepEqual(plain(calls.persisted[0].environments), []);
  assert.deepEqual(calls.memoryForgotten, ["https://box.example"], "the memory copy from that server leaves with the person");
  assert.deepEqual(calls.dropped, ["https://box.example"], "its page closes, the other accounts' stay");
});

test("forgetting a local environment whose folder the server child uses is refused with {error:active}", async () => {
  // The window may show a remote server while the child still runs on this
  // folder (A → remote R); activeId alone is not the folder in use.
  const { calls, context } = runForget({ environments: [LOCAL_FIXTURE], activeId: "r-remote" });
  // Resolved like the guard resolves the entry's dir, so the comparison holds
  // on Windows too (path.resolve turns the POSIX fixture into a drive path).
  context.runningDataDir = path.resolve(LOCAL_FIXTURE.dataDir);
  assert.deepEqual(plain(await context.forgetEnvironment("l1", true)), { ok: false, error: "active" });
  assert.deepEqual(calls.rm, []);
  assert.deepEqual(calls.persisted, [], "the live entry stays in the registry");
});

test("forgetting a local environment while a switch is in flight is refused with {error:busy}", async () => {
  const { calls, context } = runForget({ environments: [LOCAL_FIXTURE], activeId: "local" });
  context.localSwitchInFlight = true;
  assert.deepEqual(plain(await context.forgetEnvironment("l1", true)), { ok: false, error: "busy" });
  assert.deepEqual(calls.rm, []);
});

test("a purge of a missing folder still removes the entry (rm runs with force)", async () => {
  const { calls, context, rmOptions } = runForget({ environments: [LOCAL_FIXTURE], activeId: "local" });
  assert.deepEqual(plain(await context.forgetEnvironment("l1", true)), { ok: true });
  assert.deepEqual(calls.rm, [path.resolve(LOCAL_FIXTURE.dataDir)]);
  assert.deepEqual(plain(rmOptions), [{ recursive: true, force: true }]);
});

function switchFixture(t, { startResults = [], releaseLeaseThrows = false, stopUtilityServer = async () => true, acquireThrowsOn = [] } = {}) {
  const targetDir = mkdtempSync(join(tmpdir(), "omb-switch-fixture-"));
  t.after(() => rmSync(targetDir, { recursive: true, force: true }));
  const forks = [];
  let forkIndex = 0;
  let acquires = 0;
  const context = vm.createContext({
    app: { isPackaged: true },
    serverModeEnvironment: env.serverModeEnvironment,
    localSwitchInFlight: false,
    runningDataDir: null,
    serverProc: null,
    SERVER_PORT: 8799,
    // #6833: switch code now consults ownership even before ready.
    // These synchronous fixtures have no in-flight probe.
    desktopShutdownStarted: false,
    // The boot slice reads the windowless helper flag (#6555): these
    // fixtures are a normal launch with its window, never the helper.
    helperMode: false,
    serverSupervisor: {
      calls: [],
      pause() { this.calls.push("pause"); },
      resume() { this.calls.push("resume"); },
      ready(proc) { context.serverProc = proc; return true; },
      isCurrent: (proc) => proc !== null && proc === context.serverProc,
      ownedChild: () => context.serverProc,
    },
    switchLocalEnvironment,
    reviveAfterFailedSwitch,
    stopUtilityServer,
    desktopDataDirLease: { release: () => { if (releaseLeaseThrows) throw new Error("lease release exploded"); } },
    acquireDataDirLease: () => ({ release: () => {} }),
    acquireDataDirLeaseFor: (dir) => {
      if (acquireThrowsOn.includes(++acquires)) throw new Error(`lease for ${dir} is held`);
      return { release: () => {} };
    },
    fs: { promises: { mkdir: async () => {} } },
    startServerOn: async (...args) => {
      forks.push(args);
      const outcome = startResults[forkIndex++];
      return outcome === undefined ? { proc: { pid: 4000 + forkIndex } } : outcome;
    },
    environmentsState: { environments: [{ id: "l1", kind: "local", name: "Work", dataDir: targetDir }], activeId: "local" },
    desktopDataDir: () => "/Users/me/.openmausbot",
    startupEnvironmentDir: env.startupEnvironmentDir,
    withActive: env.withActive,
    persistEnvironments: (next) => { context.environmentsState = next; },
    navigateMainWindow: () => {},
    rendererOrigin: () => "http://127.0.0.1:8799",
    dialog: { showErrorBox: () => {} },
    slog: () => {},
  });
  const start = MAIN_SOURCE.indexOf("async function switchLocalEnvironmentTo(");
  const body = MAIN_SOURCE.slice(start, MAIN_SOURCE.indexOf("\nasync function switchEnvironment", start));
  assert.ok(start > 0 && body.length > 0, "the switch helper exists");
  vm.runInContext(`${body}; this.switchLocalEnvironmentTo = switchLocalEnvironmentTo;`, context);
  return { context, forks, targetDir };
}

test("a failed switch with no live child reforks the active environment once and adopts it", async (t) => {
  // releaseLease throws: the orchestrator rejects before any rollback, so
  // without the safety net nothing would be serving this environment again.
  const { context, forks, targetDir } = switchFixture(t, { releaseLeaseThrows: true });
  const result = await context.switchLocalEnvironmentTo(targetDir, "l1");
  assert.deepEqual(plain(result), { ok: false, error: "switch-failed" });
  assert.deepEqual(plain(forks), [[8799, "/Users/me/.openmausbot"]], "exactly one safety-net re-fork, on the active port and folder");
  assert.equal(context.serverProc?.pid, 4001, "the re-forked child is adopted as ready");
});

test("a rollback that could not take the previous folder's lease back is revived by taking it then", async (t) => {
  // The target child never starts; the rollback releases the target lease, then fails to re-acquire the previous one.
  const { context, forks, targetDir } = switchFixture(t, { startResults: [{ proc: null }], acquireThrowsOn: [2] });
  const result = await context.switchLocalEnvironmentTo(targetDir, "l1");
  assert.deepEqual(plain(result), { ok: false, error: "switch-failed" });
  assert.ok(context.desktopDataDirLease, "the previous folder's lease is held again");
  assert.equal(context.runningDataDir, "/Users/me/.openmausbot");
  assert.deepEqual(plain(forks.at(-1)), [8799, "/Users/me/.openmausbot"]);
  assert.equal(context.serverProc?.pid, 4002, "the revived child is adopted as ready");
  assert.equal(context.localSwitchInFlight, false);
});

test("a failed switch whose rollback restored a child does not re-fork", async (t) => {
  // startChild fails, rollback restarts the old environment: one fork for the
  // attempt, one for the rollback, none for the safety net.
  const { context, forks, targetDir } = switchFixture(t, { startResults: [{ proc: null }, { proc: { pid: 55 } }] });
  const result = await context.switchLocalEnvironmentTo(targetDir, "l1");
  assert.deepEqual(plain(result), { ok: false, error: "switch-failed" });
  assert.equal(forks.length, 2);
  assert.equal(context.serverProc?.pid, 55);
});

test("a successful switch never runs the safety net", async (t) => {
  const { context, forks, targetDir } = switchFixture(t);
  const result = await context.switchLocalEnvironmentTo(targetDir, "l1");
  assert.deepEqual(plain(result), { ok: true });
  assert.equal(forks.length, 1, "only the switch's own startChild fork");
});

test("a child that will not stop aborts the switch before its lease is handed away", async (t) => {
  const { context, forks, targetDir } = switchFixture(t, { stopUtilityServer: async () => false });
  context.serverProc = { pid: 1 };
  const result = await context.switchLocalEnvironmentTo(targetDir, "l1");
  assert.deepEqual(plain(result), { ok: false, error: "switch-failed" });
  assert.equal(forks.length, 0, "no target child starts behind a child that never stopped");
  assert.equal(context.environmentsState.activeId, "local", "the registry never moves");
});

test("a timed-out boot keeps a living child instead of posting a shutdown it applies when it finishes loading (#6833)", () => {
  const start = MAIN_SOURCE.indexOf("async function startServerOn(port,");
  const body = MAIN_SOURCE.slice(start, MAIN_SOURCE.indexOf("\nasync function startServerPackaged(", start));
  assert.match(body, /keepSlowBootChild\(/);
  // #6833: registration now gates adoption, and startup also consumes
  // its promise. Both the order and the recovery failure path must hold.
  assert.match(body, /!serverSupervisor\.holdPending\(proc\)\) \{\s*return [^;]+;\s*\}[^]*const adoption = adoptKeptChild\(proc, port, listening\);/);
  assert.match(MAIN_SOURCE, /outcome === "failed" && serverSupervisor\.pendingChild\(\) === proc\) serverSupervisor\.giveUp\(\);/);
  assert.match(body, /stopUtilityServer\(proc, \{ graceful: false \}\)/);
  assert.match(body, /pending: true/);
});

test("boot reads the environment decision before the boot lease and never creates the missing dir", () => {
  const boot = MAIN_SOURCE.slice(MAIN_SOURCE.indexOf("environmentsState = readEnvironments();"), MAIN_SOURCE.indexOf("app.setAsDefaultProtocolClient"));
  const decision = boot.indexOf("bootEnvironmentDir(");
  const lease = boot.indexOf("acquireDataDirLease(");
  assert.ok(decision > 0 && decision < lease, "the missing-dir decision must precede the boot lease");
  assert.match(boot, /activeId: LOCAL_ID/);
  assert.match(boot, /showErrorBox\(\s*"[^"]*missing[^"]*"/i);
});

// #6833: run the real boot and switch callers against one supervisor. Stub
// the process boundary, probe times and leases so no desktop or disk is used.
function desktopFixture(t) {
  const { context: ctx, targetDir } = switchFixture(t);
  const events = [];
  const children = [];
  const lease = (dir) => ({
    release: () => events.push(["release", dir]),
    utilityServerLeaseEnvironment: () => ({}),
  });
  const supervisor = createServerSupervisor({
    onPort(port) { ctx.SERVER_PORT = port; },
    onReady(proc) {
      ctx.serverProc = proc;
      events.push(["ready", proc.pid]);
    },
    onUnavailable() { ctx.serverProc = null; },
    onExhausted() { events.push(["exhausted"]); },
    stop: async () => true,
    restart: () => assert.fail("unexpected recovery"),
  });
  Object.assign(ctx, {
    serverSupervisor: supervisor, utilityServerExits: new WeakMap(),
    desktopDataDir: () => "default", runningDataDir: "named", bootDataDir: "named",
    desktopDataDirLease: lease("named"), acquireDataDirLeaseFor: lease,
    LOCAL_ID: "local", PACKAGED_SERVER_PORTS: [8800, 8801],
    SERVER_BOOT_TIMEOUT_MS: 1, SERVER_LISTENING_GRACE_MS: 1,
    serverStartConflictOnly: false, localServerAnswering: null,
    app: { isPackaged: true, getPath: () => "", getVersion: () => "", quit: () => events.push(["quit"]) },
    process: {}, secureCredentials: {}, credentialStoreUnavailable: false,
    desktopMutationToken: "", companionMutationToken: "", desktopLaunchId: "",
    CREDENTIALS_FILE: "", listUserDataNames: () => [], lastCredentialReset: () => null,
    startupPhase: () => {}, workspaceCredentialEnv: () => ({}), recoveryLanguage: () => "en",
    serverChildLaunch: () => ({}), serverChildEnvironment: ({ dataDir }) => ({ dataDir }),
    utilityProcess: { fork(_entry, _args, { env }) {
      const proc = new EventEmitter();
      children.push(proc);
      proc.pid = children.length;
      events.push(["fork", env.dataDir]);
      return proc;
    } },
    localComputerGrant: { detach() {} }, trustedApprovalMode: { rejectProcess() {} },
    managedDesktopRelay: { rejectProcess() {} },
    listeningSignal: () => ({ heard: () => false }),
    pollServerIdentity: async () => ({ outcome: "timeout" }),
    authorizeDesktopServerBoot: async ({ identity }) => identity,
    bootFailureMessage: () => "timeout",
    keepSlowBootChild: ({ outcome }, { paused }) => outcome === "timeout" && !paused,
    adoptWhenReady: async () => "failed",
    stopUtilityServer: async (proc, { graceful }) => {
      events.push(["stop", proc.pid, graceful]);
      return false;
    },
    persistEnvironments: ({ activeId }) => events.push(["persist", activeId]),
    dialog: { showErrorBox: (title) => events.push(["dialog", title]) },
  });
  const start = MAIN_SOURCE.indexOf("function adoptKeptChild(");
  const boot = MAIN_SOURCE.indexOf("const booted = await startServerPackaged();");
  const end = MAIN_SOURCE.indexOf("\n  }\n  if (desktopShutdownStarted)", boot);
  assert.ok(start > 0 && boot > start && end > boot);
  vm.runInContext(MAIN_SOURCE.slice(start, MAIN_SOURCE.indexOf("const buildErrorPage", start)) +
    `\nasync function boot() { ${MAIN_SOURCE.slice(boot, end)} }`, ctx);
  return { ctx, supervisor, children, events, targetDir };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("a named boot keeps its lease until exit and a pending fallback never quits (#6833)", async (t) => {
  const { ctx, children, events } = desktopFixture(t);
  await ctx.boot();
  await flush();
  assert.deepEqual(events, [["fork", "named"]]);
  children[0].emit("exit", 1);
  await flush();
  assert.deepEqual(events, [["fork", "named"], ["persist", "local"], ["release", "named"], ["fork", "default"]]);
});

test("a late answer adopts once and publishes only the accepted port (#6833)", async (t) => {
  const { ctx, events } = desktopFixture(t);
  ctx.adoptWhenReady = async ({ proc, port, adopt }) => {
    assert.equal(adopt(proc, port), true);
    assert.equal(adopt(proc, port + 1), false);
    return "adopted";
  };
  await ctx.boot();
  assert.equal(ctx.SERVER_PORT, 8800);
  assert.deepEqual(events, [["fork", "named"], ["ready", 1]]);
});

test("a switch owns even a probing child and blocks a sibling before fork (#6833)", async (t) => {
  const { ctx, children, supervisor, targetDir, events } = desktopFixture(t);
  let answer;
  ctx.pollServerIdentity = () => new Promise((resolve) => { answer = resolve; });
  const start = ctx.startServerOn(8800);
  assert.equal(supervisor.ownedChild(), children[0]);
  assert.equal((await ctx.startServerOn(8801)).abort, true);
  assert.equal((await ctx.switchLocalEnvironmentTo(targetDir, "l1")).ok, false);
  answer({ outcome: "ready" });
  const result = await start;
  assert.equal(result.proc, null);
  assert.equal(supervisor.ready(children[0]), false);
  assert.equal(children.length, 1);
  assert.deepEqual(events, [["fork", "named"], ["stop", 1, false], ["dialog", "Could not switch environments"]]);
});

test("a switch excludes late adoption during stop and after a failed stop (#6833)", async (t) => {
  const { ctx, supervisor, targetDir, events } = desktopFixture(t);
  let late;
  ctx.adoptWhenReady = async ({ proc, port, adopt }) => {
    late = () => adopt(proc, port);
    return "superseded";
  };
  await ctx.boot();
  let duringStop;
  ctx.stopUtilityServer = async (proc, { graceful }) => {
    duringStop = [supervisor.isPaused(), graceful, late(), supervisor.ready(proc)];
    return false;
  };
  await ctx.switchLocalEnvironmentTo(targetDir, "l1");
  assert.deepEqual(duringStop, [true, false, false, false]);
  assert.equal(late(), false);
  assert.equal(ctx.SERVER_PORT, 8799);
  assert.deepEqual(events, [["fork", "named"], ["dialog", "Could not switch environments"]]);
});

test("rollback holds a stuck target lease until actual exit, then restores the old folder (#6833)", async (t) => {
  const { ctx, children, supervisor, targetDir, events } = desktopFixture(t);
  assert.equal((await ctx.switchLocalEnvironmentTo(targetDir, "l1")).ok, false);
  assert.equal(supervisor.ownedChild(), children[0]);
  assert.equal(ctx.runningDataDir, targetDir);
  assert.deepEqual(events.filter(([name]) => name === "stop"), [["stop", 1, false]]);
  assert.deepEqual(events.filter(([name]) => name === "release"), [["release", "named"]]);
  assert.equal(children.length, 1);
  ctx.pollServerIdentity = async () => ({ outcome: "ready" });
  children[0].emit("exit", 1);
  await flush();
  assert.deepEqual(events.slice(-3), [["release", targetDir], ["fork", "named"], ["ready", 2]]);
});

test("a failed registry write cannot release a ready target whose stop timed out (#6833)", async (t) => {
  const { ctx, targetDir, children, events } = desktopFixture(t);
  ctx.pollServerIdentity = async () => ({ outcome: "ready" });
  ctx.persistEnvironments = () => { throw new Error("write failed"); };
  assert.equal((await ctx.switchLocalEnvironmentTo(targetDir, "l1")).ok, false);
  assert.deepEqual(events.slice(0, 4), [["release", "named"], ["fork", targetDir], ["ready", 1], ["stop", 1, true]]);
  assert.equal(ctx.runningDataDir, targetDir);
  assert.equal(children.length, 1);
  children[0].emit("exit", 0);
  await flush();
  assert.deepEqual(events.slice(-3), [["release", targetDir], ["fork", "named"], ["ready", 2]]);
});

test("shutdown keeps ownership and does not queue a graceful stop on a probing child (#6833)", async (t) => {
  let stop;
  const f = fixture(t, { stop: async (proc, options) => { stop = [proc, options]; return false; } });
  const child = f.spawn();
  assert.equal(await f.supervisor.shutdown(), false);
  assert.deepEqual(stop, [child, { graceful: false }]);
  assert.equal(f.supervisor.ownedChild(), child);
  child.emit("exit");
  assert.equal(f.supervisor.ownedChild(), null);
});

test("a stale recovery result after a switch cannot spend the next retry (#6833)", async (t) => {
  let finish;
  const f = fixture(t, { restart: () => new Promise((resolve) => { finish = resolve; }) });
  const first = f.spawn();
  f.supervisor.ready(first);
  first.emit("exit");
  await f.tick(10);
  f.supervisor.pause();
  f.supervisor.resume();
  finish({ abort: true });
  await f.tick(1000);
  assert.deepEqual(f.events.map(([event]) => event), ["ready", "unavailable"]);
});
