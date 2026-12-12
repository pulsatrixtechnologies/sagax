// One routine or one run asked for by itself (upstream #8814): the answer is what the list gives under that id, and
// the list is not rebuilt to find it. A server holds up to two thousand runs, and these look-ups run on every frame,
// request and tool step.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createBotAtThreadCapacity } from "../index-leaves/botAtThreadCapacity.ts";
import { listedRoutine, listedRoutineWhere, listedRun } from "./routine-lookup.ts";
import { RoutineManager, type RoutineManagerOptions } from "./routines.ts";

const dirs: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** Three routines of two bots, the first with two failed runs and one that works. */
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "routine-lookup-")); dirs.push(dir);
  let now = Date.UTC(2026, 10, 18, 14);
  let serial = 0;
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => now, botState: () => "ready",
    createTask: vi.fn(() => ({ threadId: `t-${++serial}` })), startTurn: vi.fn(async () => {}),
    engineForRun: () => ({ engine: dir }),
  };
  const manager = new RoutineManager(options);
  const schedule = { type: "cron" as const, expression: "0 15 * * *", timeZone: "UTC" };
  const inbox = manager.create({ name: "Inbox review", prompt: "Read the inbox.", botId: "osprey", schedule, autoPauseAfter: 0 });
  const digest = manager.create({ name: "Digest", prompt: "Write the digest.", botId: "osprey", schedule, autoPauseAfter: 0 });
  const audit = manager.create({ name: "Audit", prompt: "Check the ledger.", botId: "heron", schedule, autoPauseAfter: 0 });
  const flush = async () => { for (let i = 0; i < 10; i++) { await manager.tick(); await new Promise(resolve => setTimeout(resolve, 0)); } };
  const end = async (routineId: string, ok: boolean) => {
    now += 60_000;
    manager.runNow(routineId); await flush();
    const run = manager.listRuns().find(entry => entry.routineId === routineId && entry.status === "running")!;
    manager.handleRuntimeEvent({ eventId: `${run.id}-done`, provider: "fake", threadId: run.threadId!, createdAt: new Date(now).toISOString(), type: "turn.completed", ok, ...(ok ? {} : { stopReason: "error" }) });
    await flush();
    return run.id;
  };
  await end(inbox.id, true);
  await end(inbox.id, false);
  const lastFailed = await end(inbox.id, false);
  const digestRun = await end(digest.id, true);
  return { manager, inbox, digest, audit, lastFailed, digestRun };
}

describe("one routine or one run asked for by itself", () => {
  it("gives the routine exactly as the list has it, its health included, without building the list", async () => {
    const { manager, inbox, digest, audit } = await fixture();
    const listed = manager.listRoutines();
    expect(listed.find((routine) => routine.id === inbox.id)).toMatchObject({ failureStreak: 2 });
    const list = vi.spyOn(manager, "listRoutines");
    for (const routine of [inbox, digest, audit]) {
      expect(listedRoutine(manager, routine.id)).toEqual(listed.find((entry) => entry.id === routine.id));
    }
    expect(listedRoutine(manager, "no-such-routine")).toBeUndefined();
    expect(listedRoutineWhere(manager, (routine) => routine.id === digest.id && routine.botId === "osprey")).toEqual(listed.find((entry) => entry.id === digest.id));
    expect(listedRoutineWhere(manager, (routine) => routine.id === digest.id && routine.botId === "heron")).toBeUndefined();
    // The first that passes, in the list's order.
    expect(listedRoutineWhere(manager, (routine) => routine.botId === "osprey")?.id).toBe(listed.find((entry) => entry.botId === "osprey")!.id);
    expect(list).not.toHaveBeenCalled();
    // A copy, as the list gives: changing it changes nothing held.
    listedRoutine(manager, inbox.id)!.name = "Renamed";
    expect(listedRoutine(manager, inbox.id)!.name).toBe("Inbox review");
  });

  it("gives the run exactly as the run list has it, without sorting and copying every run", async () => {
    const { manager, lastFailed, digestRun } = await fixture();
    const runs = manager.listRuns();
    const list = vi.spyOn(manager, "listRuns");
    for (const id of [lastFailed, digestRun]) expect(listedRun(manager, id)).toEqual(runs.find((run) => run.id === id));
    expect(listedRun(manager, "no-such-run")).toBeUndefined();
    expect(list).not.toHaveBeenCalled();
    listedRun(manager, digestRun)!.status = "failed";
    expect(listedRun(manager, digestRun)!.status).toBe("completed");
  });

  it("asks a stand-in that only lists for its list, as before", () => {
    const routines = [{ id: "r1", botId: "osprey" }, { id: "r2", botId: "heron" }];
    const runs = [{ id: "x1" }, { id: "x2" }];
    const standIn = { listRoutines: () => routines, listRuns: () => runs };
    expect(listedRoutine(standIn, "r2")).toBe(routines[1]);
    expect(listedRoutineWhere(standIn, (routine) => routine.botId === "osprey")).toBe(routines[0]);
    expect(listedRun(standIn, "x2")).toBe(runs[1]);
    expect(listedRoutine(null, "r1")).toBeUndefined();
    expect(listedRoutine(undefined, "r1")).toBeUndefined();
    expect(listedRun(null, "x1")).toBeUndefined();
  });

  it("a bot's thread count no longer lists every run once per busy thread", async () => {
    const { manager, digestRun } = await fixture();
    const list = vi.spyOn(manager, "listRuns");
    const tasks = [{ threadId: "t-a", routineRunId: digestRun }, { threadId: "t-b", routineRunId: digestRun }, { threadId: "t-c" }];
    const host = {
      store: { tasks: () => tasks, bot: () => ({ id: "osprey" }) }, routines: manager, cfg: {},
      threadBusy: () => true, botMainThread: () => "t-c", atThreadCapacity: (input: { busyThreads: number }) => input.busyThreads,
    };
    expect(createBotAtThreadCapacity(() => host)("osprey", undefined, { excludeProactive: true })).toBe(3);
    expect(list).not.toHaveBeenCalled();
  });
});
