// Which turns arm a thread's keep-warm window: the person's own. A turn the
// server started in the same conversation (a routine run, a wait's
// follow-up) ends the window instead of leaving it paused, and the person's
// next turn arms it again. The host's facts are fakes here: the bot of a
// thread, the runs it holds, and which requests an automation started.
import { describe, expect, it } from "vitest";

import { createCacheKeepWarm, createKeepWarmTurns, PING_AFTER_MS, type KeepWarmDeps, type KeepWarmPingResult } from "./cache-keepwarm.ts";

const MIN = 60_000;
const CHAT = "chat-thread";
const BIG_CONTEXT = 200_000;
const WARM: KeepWarmPingResult = { ok: true, input: 4, cacheRead: 154_000, cacheWrite: 30, output: 2, costUsd: 0.05, model: "fixture-model" };

function fixture() {
  let now = 5_000_000;
  let timers: Array<{ at: number; fn: () => void; live: boolean }> = [];
  const pings: string[] = [];
  const holds: Array<number | null> = [];
  let reply: KeepWarmPingResult = WARM;
  const deps: KeepWarmDeps = {
    now: () => now,
    after: (ms, fn) => {
      const timer = { at: now + ms, fn, live: true };
      timers.push(timer);
      return { cancel: () => { timer.live = false; } };
    },
    windowMs: () => 3 * 60 * MIN,
    ineligible: () => null,
    busy: () => false,
    overBudget: () => false,
    ping: async (target) => { pings.push(target.threadId); return reply; },
    hold: (_target, until) => { holds.push(until); },
    book: () => {},
    changed: () => {},
    log: () => {},
  };
  const keepWarm = createCacheKeepWarm(deps);
  /** Every run the host remembers, finished ones included. */
  const runs: Array<{ threadId: string; status: "running" | "completed" }> = [];
  /** Threads whose current request an automation started. */
  const automation = new Set<string>();
  const host = {
    keepWarm,
    botFor: () => ({ id: "fixture-bot" }),
    automated: (threadId: string) => automation.has(threadId) || runs.some((run) => run.threadId === threadId && run.status === "running"),
  };
  const turns = createKeepWarmTurns(host);
  const turn = (threadId = CHAT) => {
    turns.turnStarted(threadId, "fixture-engine");
    turns.contextMeasured(threadId, BIG_CONTEXT);
    turns.turnCompleted(threadId, { ok: true });
  };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((timer) => timer.live && timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      now = next.at;
      next.live = false;
      next.fn();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    }
    now = end;
    timers = timers.filter((timer) => timer.live);
  };
  return {
    keepWarm, turns, runs, automation, pings, holds, turn, advance,
    replyWith: (result: KeepWarmPingResult) => { reply = result; },
    liveTimers: () => timers.filter((timer) => timer.live).length,
  };
}

describe("keep-warm and the turns of a thread", () => {
  it("arms the window after the person's own turn", () => {
    const f = fixture();
    f.turn();
    expect(f.keepWarm.status(CHAT)).toMatchObject({ state: "warm", nextPingAt: expect.any(Number) });
  });

  it("ends the window when a wait's follow-up runs in the chat, and arms it again on the person's next turn", async () => {
    const f = fixture();
    f.turn();
    // the follow-up: a run that works in the chat it was asked in
    const followUp = { threadId: CHAT, status: "running" as "running" | "completed" };
    f.runs.push(followUp);
    f.automation.add(CHAT);
    f.turns.turnStarted(CHAT, "fixture-engine");
    expect(f.keepWarm.status(CHAT), "no window left paused under the follow-up").toBeUndefined();
    expect(f.holds.at(-1)).toBeNull();
    f.turns.contextMeasured(CHAT, BIG_CONTEXT);
    f.turns.turnCompleted(CHAT, { ok: true });
    followUp.status = "completed";
    f.automation.delete(CHAT);
    expect(f.keepWarm.status(CHAT)).toBeUndefined();
    expect(f.liveTimers()).toBe(0);
    // the run stays in the host's list; the person's chat is theirs again
    f.turn();
    expect(f.keepWarm.status(CHAT)).toMatchObject({ state: "warm", nextPingAt: expect.any(Number) });
    await f.advance(PING_AFTER_MS);
    expect(f.pings).toEqual([CHAT]);
  });

  it("never arms a window for a routine run's own conversation", async () => {
    const f = fixture();
    f.runs.push({ threadId: "run-thread", status: "running" });
    f.automation.add("run-thread");
    f.turn("run-thread");
    expect(f.keepWarm.status("run-thread")).toBeUndefined();
    await f.advance(3 * 60 * MIN);
    expect(f.pings).toEqual([]);
  });

  it("ends the window of a turn that has no bot or no engine left", () => {
    const f = fixture();
    f.turn();
    f.turns.turnStarted(CHAT, undefined);
    expect(f.keepWarm.status(CHAT)).toBeUndefined();
    f.turns.turnCompleted(CHAT, { ok: true });
    expect(f.keepWarm.status(CHAT)).toBeUndefined();
  });

  it("keeps why a window stopped, and its last ping, through a follow-up's turn", async () => {
    const f = fixture();
    f.replyWith({ ...WARM, cacheRead: 100_000, cacheWrite: 10_000 });
    f.turn();
    await f.advance(PING_AFTER_MS);
    const stopped = f.keepWarm.status(CHAT);
    expect(stopped).toMatchObject({ state: "stopped", stopped: expect.stringContaining("the cache was already gone"), last: { read: 100_000, write: 10_000 } });
    f.automation.add(CHAT);
    f.turns.turnStarted(CHAT, "fixture-engine");
    f.turns.turnCompleted(CHAT, { ok: true });
    expect(f.keepWarm.status(CHAT)).toEqual(stopped);
  });
});
