import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAskBotAndWait } from "../index-leaves/askBotAndWait.ts";
import { enterGlobalTurn } from "../turns/global-turn-limit.ts";
import { RoutineManager, type RoutineManagerOptions } from "./routines.ts";

const MINUTE = 60_000;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A server with one place, and routines whose turns enter its line as startTurn does. */
function harness() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-place-wait-"));
  dirs.push(dir);
  let now = new Date(2026, 7, 17, 8, 0, 0).getTime(), threads = 0;
  const cfg = { threads: { maxGlobalTurns: 1 as number | undefined } };
  const claims = new Map<string, { live: boolean }>();
  const places = new Map<string, () => void>();
  const interrupted: string[] = [];
  const host: Record<string, any> = {
    store: { appendMessage: () => ({ id: "row" }), removeMessage: () => {} },
    cfg, turnSpeakerPrincipals: new Map(), joinPerson: () => "one", awaitedAsks: new Set(), sandboxWakeNoted: new Map(),
    watchdog: { peek: () => undefined, setWaitingOnComputer: () => {} }, coordinator: { node: () => undefined },
  };
  const enter = (threadId: string) => {
    const claim = { live: true };
    claims.set(threadId, claim);
    const keep = (release?: () => void) => { if (release) places.set(threadId, release); };
    const slot = enterGlobalTurn(host, threadId, `turn-${threadId}`, () => claim.live);
    if (typeof slot === "function") keep(slot); else void slot.then(keep);
  };
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => now, emit: () => {}, botState: () => "ready",
    createTask: () => ({ threadId: `run-${++threads}` }),
    createGoalTask: () => ({ threadId: `run-${++threads}` }), goalState: () => "ready",
    startTurn: async (_bot, threadId) => enter(threadId),
    startGoal: async (_group, threadId) => enter(threadId),
    interruptTurn: async (_bot, threadId) => { interrupted.push(threadId); claims.get(threadId)!.live = false; },
    interruptGoal: async (_group, threadId) => { interrupted.push(threadId); claims.get(threadId)!.live = false; },
    turnAlive: () => true,
  };
  const h = {
    cfg, enter, interrupted, options, host,
    manager: new RoutineManager(options),
    open: () => { host.routines = h.manager = new RoutineManager(options); },
    working: (threadId: string) => places.has(threadId),
    end: async (threadId: string) => { places.get(threadId)!(); places.delete(threadId); await Promise.resolve(); },
    pass: async (minutes: number) => { now += minutes * MINUTE; await h.manager.tick(); },
    create: (extra = {}) => h.manager.create({ name: "Digest", prompt: "Write it", botId: "bot", timeoutMinutes: 5,
      schedule: { type: "interval", everyMinutes: 30, anchorAt: now + 30 * MINUTE }, ...extra }),
    run: () => h.manager.listRuns()[0]!,
    event: (type: string, extra = {}) => h.manager.handleRuntimeEvent({ eventId: type, provider: "fake", threadId: h.run().threadId!,
      createdAt: new Date(now).toISOString(), type, ...extra } as never),
  };
  host.routines = h.manager;
  return h;
}

describe("a routine's run limit and the wait for a place (#10587)", () => {
  it.each([["bot", {}], ["room goal", { target: "room-goal", groupId: "room" }]])("a %s run behind a long turn still gets its whole limit", async (_what, extra) => {
    const h = harness();
    h.enter("long");
    h.manager.runNow(h.create(extra).id);
    await h.pass(0);
    await h.pass(20);
    expect(h.run()).toMatchObject({ status: "running", threadId: "run-1" });
    expect(h.working("run-1")).toBe(false);
    await h.end("long");
    expect(h.working("run-1")).toBe(true);
    await h.pass(4);
    expect(h.run().status).toBe("running");
    await h.pass(1);
    expect(h.run()).toMatchObject({ status: "failed", error: "Stopped after reaching the 5-minute run limit" });
    expect(h.interrupted).toEqual(["run-1"]);
  });

  it("keeps the work done before a second wait of the same run", async () => {
    const h = harness();
    h.manager.runNow(h.create().id);
    await h.pass(0);
    await h.pass(3);
    await h.end("run-1");
    h.enter("long");
    h.enter("run-1");
    await h.pass(10);
    expect(h.run().status).toBe("running");
    await h.end("long");
    await h.pass(1);
    expect(h.run().status).toBe("running");
    await h.pass(1);
    expect(h.run().status).toBe("failed");
  });

  it("without a server limit, the run limit counts from the start as before", async () => {
    const h = harness();
    h.cfg.threads.maxGlobalTurns = undefined;
    h.enter("long");
    h.manager.runNow(h.create().id);
    await h.pass(0);
    expect(h.run()).not.toHaveProperty("placeWait");
    await h.pass(5);
    expect(h.run().status).toBe("failed");
  });

  it("Stop during the wait ends the run, and its next one starts with its own limit", async () => {
    const h = harness();
    h.enter("long");
    const routine = h.create();
    h.manager.runNow(routine.id);
    await h.pass(0);
    await h.pass(10);
    await h.manager.cancelRun(h.run().id);
    expect(h.run().status).toBe("cancelled");
    h.manager.runNow(routine.id);
    await h.pass(0);
    await h.pass(10);
    const next = h.manager.listRuns().find((run) => run.threadId === "run-2")!;
    expect(next.status).toBe("running");
    await h.end("long");
    await expect.poll(() => h.working("run-2")).toBe(true);
    expect(h.working("run-1")).toBe(false);
    await h.pass(5);
    expect(h.manager.listRuns().find((run) => run.threadId === "run-2")!.status).toBe("failed");
  });

  it("an occurrence due during the wait neither replaces the run nor starts a second one", async () => {
    const h = harness();
    h.enter("long");
    const routine = h.create();
    h.manager.runNow(routine.id);
    await h.pass(0);
    await h.pass(40);
    expect(h.manager.listRuns().map((run) => [run.threadId, run.status])).toEqual([["run-1", "running"]]);
    expect(h.manager.listRoutines()[0]!.nextRunAt).toBeGreaterThan(h.options.now!());
  });

  it("a restart during the wait keeps that wait out of the limit", async () => {
    const h = harness();
    h.enter("long");
    h.manager.runNow(h.create().id);
    await h.pass(0);
    await h.pass(20);
    h.manager.pause();
    h.open();
    expect(h.manager.takeRestartResumes()).toHaveLength(1);
    await h.pass(4);
    expect(h.run().status).toBe("running");
    await h.pass(1);
    expect(h.run().status).toBe("failed");
  });

  it("a card the person has not answered still holds the run without ending it (#1745)", async () => {
    const h = harness();
    h.manager.runNow(h.create().id);
    await h.pass(0);
    h.event("request.opened", { requestId: "card", title: "Send it?" });
    await h.pass(20);
    expect(h.run().status).toBe("waiting");
    expect(h.run()).not.toHaveProperty("placeWait");
  });
});

async function parallelParts() {
  const h = harness();
  h.manager.runNow(h.create().id);
  await h.pass(0);
  const listeners = new Set<(event: object) => void>();
  Object.assign(h.host.store, { bot: () => ({ id: "bot" }) });
  Object.assign(h.host, {
    bus: { subscribe: (fn: (event: object) => void) => { listeners.add(fn); return () => listeners.delete(fn); } },
    isUnattended: () => true, shouldIgnoreProviderEvent: () => false, startTurn: async () => {},
  });
  const ask = createAskBotAndWait(() => h.host);
  const part = (threadId: string) => {
    const result = ask("bot", "work", 0, undefined, "run-1", threadId, { timeoutMs: MINUTE, workBudget: true });
    const current = [...h.host.awaitedAsks].find(entry => entry.threadId === threadId);
    return {
      wait: (value: boolean) => current.capacityWait(value),
      finish: () => {
        for (const listener of listeners) listener({ type: "turn.completed", threadId, ok: true });
        return result;
      },
    };
  };
  return { ...h, part };
}

it("counts overlapping work once and pauses only while every part waits", async () => {
  const h = await parallelParts();
  const a = h.part("a");
  a.wait(true);
  await h.pass(6);
  const b = h.part("b");
  await h.pass(2);
  a.wait(false);
  await h.pass(1);
  b.wait(true);
  await h.pass(1);
  await a.finish();
  await h.pass(8);
  expect.soft(h.run().status).toBe("running");
  b.wait(false);
  await h.pass(1);
  await b.finish();
  expect(h.run().status).toBe("failed");
  expect(h.interrupted).toEqual(["run-1"]);
});

it("closes a cancelled run's wait immediately even if its part answers later", async () => {
  const h = await parallelParts();
  const a = h.part("a");
  a.wait(true);
  await h.pass(7);
  const stopped = await h.manager.cancelRun(h.run().id);
  expect.soft(stopped?.placeWait).toEqual({ startedAt: stopped?.startedAt, ms: 7 * MINUTE });
  await h.pass(3);
  await a.finish();
  expect(h.run().placeWait?.ms).toBe(7 * MINUTE);
});
