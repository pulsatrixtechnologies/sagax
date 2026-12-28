import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createRoutineWakeHold, rememberRoutineWake, routineWakeDecision, routineWakeSettings } from "./routine-wake.mjs";

test("the hold is on only when enabled, plugged in, and the server says a routine is due or running", () => {
  const due = { hold: true, reason: "due", at: 1_700_000_000_000 };
  assert.deepEqual(routineWakeDecision({ enabled: true, onBattery: false, status: due }), { hold: true, reason: "due", at: 1_700_000_000_000 });
  assert.deepEqual(routineWakeDecision({ enabled: true, onBattery: false, status: { hold: true, reason: "running" } }), { hold: true, reason: "running", at: null });
  assert.deepEqual(routineWakeDecision({ enabled: true, onBattery: false, status: { hold: false } }), { hold: false, reason: "idle", at: null });
  assert.deepEqual(routineWakeDecision({ enabled: true, onBattery: false, status: null }), { hold: false, reason: "idle", at: null });
  assert.deepEqual(routineWakeDecision({ enabled: true, onBattery: true, status: due }), { hold: false, reason: "battery", at: null });
  assert.deepEqual(routineWakeDecision({ enabled: false, onBattery: false, status: due }), { hold: false, reason: "off", at: null });
});

test("the toggle is on until switched off, and survives a reread", () => {
  const dir = mkdtempSync(join(tmpdir(), "omb-routine-wake-"));
  try {
    assert.deepEqual(routineWakeSettings(dir), { keepAwake: true });
    rememberRoutineWake(dir, false);
    assert.deepEqual(routineWakeSettings(dir), { keepAwake: false });
    rememberRoutineWake(dir, true);
    assert.deepEqual(routineWakeSettings(dir), { keepAwake: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one assertion is taken while a hold is warranted and released when it is not, or on stop", async () => {
  const calls = [];
  let nextId = 1;
  const started = new Set();
  const blocker = {
    start(type) { const id = nextId++; started.add(id); calls.push(["start", type, id]); return id; },
    stop(id) { started.delete(id); calls.push(["stop", id]); },
    isStarted: (id) => started.has(id),
  };
  let status = { hold: true, reason: "due", at: 42 };
  let onBattery = false;
  let keepAwake = true;
  const hold = createRoutineWakeHold({
    fetchStatus: async () => status,
    isOnBattery: () => onBattery,
    blocker,
    settings: () => ({ keepAwake }),
    log() {},
    pollMs: 60_000,
  });

  assert.deepEqual(await hold.poll(), { hold: true, reason: "due", at: 42, keepAwake: true, onBattery: false });
  assert.equal(hold.holding(), true);
  // a second warranted poll takes no second assertion
  await hold.poll();
  assert.deepEqual(calls, [["start", "prevent-app-suspension", 1]]);

  // unplugged: released; plugged back in: taken again
  onBattery = true;
  assert.equal((await hold.poll()).reason, "battery");
  assert.equal(hold.holding(), false);
  onBattery = false;
  await hold.poll();
  assert.equal(hold.holding(), true);

  // the server going away releases; the toggle going off releases
  status = null;
  assert.equal((await hold.poll()).reason, "idle");
  assert.equal(hold.holding(), false);
  status = { hold: true, reason: "running" };
  keepAwake = false;
  assert.equal((await hold.poll()).reason, "off");
  assert.equal(hold.holding(), false);

  keepAwake = true;
  await hold.poll();
  assert.equal(hold.holding(), true);
  hold.stop();
  assert.equal(hold.holding(), false);
  assert.deepEqual(calls.at(-1), ["stop", 3]);
});
test("a status request pending at stop cannot reacquire a hold", async () => {
  const { promise, resolve } = Promise.withResolvers();
  const hold = createRoutineWakeHold({
    fetchStatus: () => promise,
    isOnBattery: () => false,
    blocker: { start: () => assert.fail("a stopped poll acquired a hold") },
    settings: () => ({ keepAwake: true }),
  });
  const pending = hold.poll();
  hold.stop();
  resolve({ hold: true, reason: "running" });
  assert.equal((await pending).reason, "stopped");
  assert.equal(hold.holding(), false);
 });

test("local work holds on battery, bridges short gaps and respects the switch", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let enabled = true;
  const ids = new Set();
  const wake = createRoutineWakeHold({
    fetchStatus: async () => ({ hold: false }),
    isOnBattery: () => true,
    settings: () => ({ keepAwake: enabled }),
    blocker: {
      start: () => { ids.add(1); return 1; },
      stop: id => ids.delete(id),
      isStarted: id => ids.has(id),
    },
  });
  wake.setWorking(true);
  assert.equal(wake.holding(), true);
  assert.equal((await wake.poll()).reason, "working");
  wake.setWorking(false);
  t.mock.timers.tick(59_999);
  assert.equal(wake.state().reason, "finishing");
  wake.setWorking(true);
  t.mock.timers.tick(1);
  assert.equal(wake.holding(), true);
  wake.setWorking(false);
  t.mock.timers.tick(60_000);
  assert.equal(wake.holding(), false);
  wake.setWorking(true);
  enabled = false;
  await wake.poll();
  assert.equal(wake.holding(), false);
  enabled = true;
  await wake.poll();
  assert.equal(wake.holding(), true);
  wake.stop();
  assert.equal(wake.holding(), false);
});
