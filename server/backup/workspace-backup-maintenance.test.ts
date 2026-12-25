import { setTimeout as delay } from "node:timers/promises";
import { expect, it } from "vitest";
import { WorkspaceBackupMaintenance } from "./workspace-backup-maintenance.ts";

it("refuses in-flight requests and turns, gates new work, and unlocks on failure", async () => {
  const gate = new WorkspaceBackupMaintenance();
  let idle = true;
  let pauses = 0;
  let resumes = 0;
  const hooks = { idle: () => idle, pause: () => { pauses++; }, resume: () => { resumes++; }, flush: async () => {} };
  const release = gate.request();
  await expect(gate.run(async () => {}, hooks)).rejects.toMatchObject({ status: 409 });
  release();
  idle = false;
  await expect(gate.run(async () => {}, hooks)).rejects.toMatchObject({ status: 409 });
  idle = true;
  await expect(gate.run(async () => {
    expect(() => gate.request()).toThrow(/backup is in progress/);
    throw new Error("disk full");
  }, hooks)).rejects.toThrow("disk full");
  expect({ pauses, resumes, active: gate.active }).toEqual({ pauses: 1, resumes: 1, active: false });
  await gate.run(async () => "staged", hooks, true);
  expect(() => gate.assertAvailable()).toThrow(/restart/);
  expect(gate.pendingRestore).toBe(true);
  expect(resumes).toBe(1);
});

const queue = (signal = new AbortController().signal) => ({ signal, claim: () => () => {} });
const quietHooks = (idle: () => boolean) => ({ idle, pause: () => {}, resume: () => {}, flush: async () => {} });

it("queues an export until writes are finished, then runs it once with the last version", async () => {
  const gate = new WorkspaceBackupMaintenance();
  let idle = false;
  let version = "first";
  const archives: string[] = [];
  const release = gate.request();
  const queued = gate.runWhenQuiet(async () => { archives.push(version); }, quietHooks(() => idle), false, queue());
  await delay(600);
  // A queued export holds nothing: writes go on and new ones are accepted.
  expect(gate.active).toBe(false);
  gate.request()();
  version = "second";
  release();
  await delay(600);
  expect(archives).toEqual([]);
  version = "last";
  idle = true;
  await queued;
  expect(archives).toEqual(["last"]);
  expect(gate.active).toBe(false);
});

it("keeps an export queued when work shows up while it flushes", async () => {
  const gate = new WorkspaceBackupMaintenance();
  let idle = true;
  let flushes = 0;
  let resumes = 0;
  let runs = 0;
  await gate.runWhenQuiet(async () => { runs++; }, {
    idle: () => idle, pause: () => {}, resume: () => { resumes++; },
    flush: async () => { if (!flushes++) { idle = false; setTimeout(() => { idle = true; }, 300); } },
  }, false, queue());
  expect({ flushes, resumes, runs, active: gate.active }).toEqual({ flushes: 2, resumes: 2, runs: 1, active: false });
});

it("drops a queued export, reports a failed one once, and queues neither a restore nor a plain run", async () => {
  const gate = new WorkspaceBackupMaintenance();
  const release = gate.request();
  const left = new AbortController();
  let runs = 0;
  const work = async () => { runs++; };
  const queued = gate.runWhenQuiet(work, quietHooks(() => true), false, queue(left.signal));
  left.abort();
  await expect(queued).rejects.toThrow(/aborted/);
  await expect(gate.runWhenQuiet(work, quietHooks(() => true), true, queue())).rejects.toMatchObject({ status: 409 });
  await expect(gate.runWhenQuiet(work, quietHooks(() => true))).rejects.toMatchObject({ status: 409 });
  release();
  expect(runs).toBe(0);
  await expect(gate.runWhenQuiet(async () => { runs++; throw Object.assign(new Error("four backup files"), { status: 409 }); }, quietHooks(() => true), false, queue())).rejects.toThrow("four backup files");
  expect(runs).toBe(1);
});

it("runs a queued export only once the backup operation slot is free, and gives the slot back", async () => {
  const gate = new WorkspaceBackupMaintenance();
  let taken = true;
  let releases = 0;
  let runs = 0;
  const queued = gate.runWhenQuiet(async () => { runs++; }, quietHooks(() => true), false,
    { signal: new AbortController().signal, claim: () => (taken ? null : () => { releases++; }) });
  await delay(400);
  expect(runs).toBe(0);
  taken = false;
  await queued;
  expect({ runs, releases }).toEqual({ runs: 1, releases: 1 });
});
