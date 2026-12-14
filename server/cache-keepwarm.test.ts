// The keep-warm window on a manual clock: when it pings, what stops it, and
// that a busy thread, a new turn, a deletion or a quit never leaves a ping
// or a held session behind. Rules from Cache Tax (MIT), hooks/register.ts.
import { describe, expect, it } from "vitest";

import {
  BUSY_RETRY_MS,
  CACHE_TTL_MS,
  COLD_PAUSE_MS,
  createCacheKeepWarm,
  keepWarmBusy,
  MIN_CONTEXT_TOKENS,
  PING_AFTER_MS,
  pingWasWarm,
  type KeepWarmDeps,
  type KeepWarmPingResult,
  type KeepWarmTarget,
} from "./cache-keepwarm.ts";
import { cacheKeepWarmSettings, parseConfigPatch } from "./config.ts";

const MIN = 60_000;
const T: KeepWarmTarget = { threadId: "t1", botId: "b1", instanceId: "claude" };
const WARM: KeepWarmPingResult = { ok: true, input: 4, cacheRead: 154_000, cacheWrite: 30, output: 2, costUsd: 0.05, model: "claude-opus-5-5" };
const BIG = { ok: true, contextTokens: 200_000 };

/** A manual clock and every dependency as a recorded fake. */
function harness(overrides: Partial<KeepWarmDeps> = {}) {
  let now = 1_000_000;
  let timers: Array<{ at: number; fn: () => void; live: boolean }> = [];
  const pings: KeepWarmTarget[] = [];
  const booked: KeepWarmPingResult[] = [];
  const holds: Array<number | null> = [];
  const lines: string[] = [];
  let replies: KeepWarmPingResult[] = [];
  let pending: { resolve: (r: KeepWarmPingResult) => void; signal: AbortSignal } | null = null;
  const state = { windowMs: 3 * 60 * MIN as number | null, ineligible: null as string | null, busy: false, overBudget: false, manual: false };
  const deps: KeepWarmDeps = {
    now: () => now,
    after: (ms, fn) => {
      const timer = { at: now + ms, fn, live: true };
      timers.push(timer);
      return { cancel: () => { timer.live = false; } };
    },
    windowMs: () => state.windowMs,
    ineligible: () => state.ineligible,
    busy: () => state.busy,
    overBudget: () => state.overBudget,
    ping: (target, signal) => {
      pings.push(target);
      if (state.manual) return new Promise((resolve) => { pending = { resolve, signal }; });
      return Promise.resolve(replies.shift() ?? WARM);
    },
    hold: (_target, until) => { holds.push(until); },
    book: (_target, result) => { booked.push(result); },
    changed: () => {},
    log: (line) => { lines.push(line); },
    ...overrides,
  };
  const keepWarm = createCacheKeepWarm(deps);
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  /** Moves the clock, firing each due timer in order. */
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers = timers.filter((timer) => timer.live);
      const next = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      now = next.at;
      next.live = false;
      next.fn();
      await flush();
    }
    now = end;
  };
  return {
    keepWarm, state, pings, booked, holds, lines, advance, flush,
    reply: (...results: KeepWarmPingResult[]) => { replies = results; },
    settle: async (result: KeepWarmPingResult) => { pending?.resolve(result); pending = null; await flush(); },
    aborted: () => pending?.signal.aborted ?? true,
    liveTimers: () => timers.filter((timer) => timer.live).length,
  };
}

describe("cache keep-warm", () => {
  it("pings once per idle stretch, 50 minutes after the last request, until the window ends", async () => {
    const h = harness();
    h.keepWarm.noteTurnCompleted(T, BIG);
    expect(h.holds).toEqual([1_000_000 + 3 * 60 * MIN]);
    expect(h.keepWarm.status("t1")).toMatchObject({ state: "warm", nextPingAt: 1_000_000 + PING_AFTER_MS });
    await h.advance(PING_AFTER_MS - MIN);
    expect(h.pings).toHaveLength(0);
    await h.advance(MIN);
    expect(h.pings).toEqual([T]);
    expect(h.booked).toEqual([WARM]);
    expect(h.keepWarm.status("t1")).toMatchObject({ state: "warm", last: { read: 154_000, write: 30, costUsd: 0.05 } });
    // 3h window: pings at 50, 100 and 150 minutes, none at 200
    await h.advance(3 * 60 * MIN);
    expect(h.pings).toHaveLength(3);
    expect(h.keepWarm.status("t1")).toBeUndefined();
    expect(h.holds.at(-1)).toBeNull();
    expect(h.liveTimers()).toBe(0);
  });

  it("stops when a ping writes a tenth of what it read", async () => {
    // The old case mixed a tenth-write with a ping that read and wrote nothing.
    // A tenth-write is still a cold cache and still stops at once. A zero ping
    // is a failed request and is covered by the retry test below.
    expect(pingWasWarm(150_000, 14_999)).toBe(true);
    expect(pingWasWarm(150_000, 15_000)).toBe(false);
    const h = harness();
    h.reply({ ...WARM, cacheRead: 100_000, cacheWrite: 10_000 });
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(3 * 60 * MIN);
    expect(h.pings).toHaveLength(1);
    // the cold ping was paid for, so it is booked
    expect(h.booked).toHaveLength(1);
    expect(h.keepWarm.status("t1")).toMatchObject({ state: "stopped", stopped: expect.stringContaining("the cache was already gone") });
    expect(h.holds.at(-1)).toBeNull();
  });

  it("retries once when a ping reads and writes nothing before declaring the cache cold", async () => {
    expect(pingWasWarm(0, 0)).toBe(false);
    const zero = { ...WARM, cacheRead: 0, cacheWrite: 0 };
    const h = harness();
    h.reply(zero, zero);
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(PING_AFTER_MS);
    expect(h.pings).toHaveLength(1);
    expect(h.booked).toHaveLength(1);
    expect(h.keepWarm.status("t1")).toMatchObject({ state: "warm", nextPingAt: 1_000_000 + PING_AFTER_MS + BUSY_RETRY_MS });
    await h.advance(BUSY_RETRY_MS);
    expect(h.pings).toHaveLength(2);
    expect(h.booked).toHaveLength(2);
    expect(h.keepWarm.status("t1")).toMatchObject({ state: "stopped", stopped: expect.stringContaining("the cache was already gone") });
    expect(h.holds.at(-1)).toBeNull();
    // The retried empty ping is not a cold miss. One confirmed miss does not pause the bot.
    expect(h.lines.some((line) => line.includes("paused"))).toBe(false);
    h.reply({ ...WARM, cacheRead: 100_000, cacheWrite: 10_000 });
    h.keepWarm.noteTurnCompleted({ ...T, threadId: "t2" }, BIG);
    await h.advance(PING_AFTER_MS);
    expect(h.pings).toHaveLength(3);
  });

  it("keeps pinging after a failed ping that recovers, and forgets the retry after a real turn", async () => {
    const h = harness();
    h.reply({ ...WARM, cacheRead: 0, cacheWrite: 0 }, WARM);
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(PING_AFTER_MS + BUSY_RETRY_MS);
    expect(h.pings).toHaveLength(2);
    expect(h.keepWarm.status("t1")).toMatchObject({ state: "warm" });
    // A fresh turn resets the retry budget: a second zero ping gets its own retry.
    h.keepWarm.noteTurnCompleted(T, BIG);
    h.reply({ ...WARM, cacheRead: 0, cacheWrite: 0 }, { ...WARM, cacheRead: 0, cacheWrite: 0 });
    await h.advance(PING_AFTER_MS + BUSY_RETRY_MS);
    expect(h.pings).toHaveLength(4);
    expect(h.keepWarm.status("t1")).toMatchObject({ state: "stopped", stopped: expect.stringContaining("the cache was already gone") });
  });

  it("pauses keep-warm for a bot after two cold pings in a row, and server-wide after three, until a day passes", async () => {
    const COLD = { ...WARM, cacheRead: 0, cacheWrite: 120_000 } as KeepWarmPingResult;
    const h = harness();
    h.reply(COLD, COLD, COLD, COLD);
    for (const threadId of ["t1", "t2"]) {
      h.keepWarm.noteTurnCompleted({ ...T, threadId }, BIG);
      await h.advance(3 * 60 * MIN);
    }
    expect(h.pings).toHaveLength(2);
    // a third big turn of the same bot arms nothing: no third paid miss
    h.keepWarm.noteTurnCompleted({ ...T, threadId: "t3" }, BIG);
    await h.advance(3 * 60 * MIN);
    expect(h.pings).toHaveLength(2);
    expect(h.keepWarm.status("t3")).toMatchObject({ state: "stopped", stopped: expect.stringContaining("paused for this bot") });
    // another bot pays one more miss, then the whole server pauses
    h.keepWarm.noteTurnCompleted({ ...T, botId: "b2", threadId: "u1" }, BIG);
    await h.advance(3 * 60 * MIN);
    expect(h.pings).toHaveLength(3);
    h.keepWarm.noteTurnCompleted({ ...T, botId: "b3", threadId: "v1" }, BIG);
    await h.advance(3 * 60 * MIN);
    expect(h.pings).toHaveLength(3);
    expect(h.keepWarm.status("v1")).toMatchObject({ state: "stopped", stopped: expect.stringContaining("paused on this server") });
    // a day later, a window arms again, and a warm ping clears the count
    await h.advance(COLD_PAUSE_MS);
    h.reply(WARM, WARM);
    h.keepWarm.noteTurnCompleted({ ...T, threadId: "t4" }, BIG);
    await h.advance(PING_AFTER_MS);
    expect(h.pings).toHaveLength(4);
    expect(h.keepWarm.status("t4")).toMatchObject({ state: "warm" });
  });

  // D-20261210-015: two days without a ping could not be told apart from a
  // pause, an ineligible engine or a ping that failed: each is one log line.
  it("logs each ping, each stop and pause with its reason, and an ineligible bot once", async () => {
    const h = harness();
    h.reply(WARM, { ok: false, reason: "the conversation's Claude session has closed" });
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(2 * PING_AFTER_MS);
    expect(h.lines).toEqual([
      "cache keep-warm: thread t1 (bot b1) ping read 154k wrote 30 tokens (warm)",
      "cache keep-warm: thread t1 (bot b1) stopped: the conversation's Claude session has closed",
    ]);
    h.lines.length = 0;
    const cold = { ...WARM, cacheRead: 0, cacheWrite: 90_000 };
    h.reply(cold, cold);
    for (const threadId of ["c1", "c2"]) {
      h.keepWarm.noteTurnCompleted({ ...T, threadId }, BIG);
      await h.advance(PING_AFTER_MS);
    }
    expect(h.lines).toContain("cache keep-warm: paused 24 h for bot b1: its last 2 pings found the cache already gone");
    h.lines.length = 0;
    h.keepWarm.noteTurnCompleted({ ...T, threadId: "c3" }, BIG);
    h.keepWarm.noteTurnCompleted({ ...T, threadId: "c4" }, BIG);
    expect(h.lines).toEqual(["cache keep-warm: bot b1: keep-warm is paused for this bot: its last 2 pings found the cache already gone"]);
    h.lines.length = 0;
    const other = harness();
    other.state.ineligible = "keep-warm runs only on a Claude subscription sign-in";
    other.keepWarm.noteTurnCompleted(T, BIG);
    other.keepWarm.noteTurnCompleted({ ...T, threadId: "t2" }, BIG);
    expect(other.lines).toEqual(["cache keep-warm: bot b1 is not kept warm: keep-warm runs only on a Claude subscription sign-in"]);
    // nothing of a prompt or a message is ever in a line
    expect([...h.lines, ...other.lines].join("\n")).not.toMatch(/system|prompt text/);
  });

  it("stops on a failed ping and on the account's usage limit, booking nothing", async () => {
    const h = harness();
    h.reply({ ok: false, reason: "the account's usage limit refused the ping", limit: true });
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(3 * 60 * MIN);
    expect(h.pings).toHaveLength(1);
    expect(h.booked).toEqual([]);
    expect(h.keepWarm.status("t1")).toEqual({ state: "stopped", stopped: "the account's usage limit refused the ping" });
  });

  it("arms only for a finished turn with a big context on an eligible engine, with keep-warm on", async () => {
    const small = harness();
    small.keepWarm.noteTurnCompleted(T, { ok: true, contextTokens: MIN_CONTEXT_TOKENS - 1 });
    const failed = harness();
    failed.keepWarm.noteTurnCompleted(T, { ok: false, contextTokens: 200_000 });
    const off = harness();
    off.state.windowMs = null;
    off.keepWarm.noteTurnCompleted(T, BIG);
    const apiKey = harness();
    apiKey.state.ineligible = "keep-warm runs only on a Claude subscription sign-in";
    apiKey.keepWarm.noteTurnCompleted(T, BIG);
    for (const h of [small, failed, off, apiKey]) {
      await h.advance(3 * 60 * MIN);
      expect(h.pings).toEqual([]);
      expect(h.holds).toEqual([]);
      expect(h.keepWarm.status("t1")).toBeUndefined();
    }
  });

  it("never pings during a turn, aborts one in flight, and re-arms from the turn's end", async () => {
    const h = harness();
    h.state.manual = true;
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(PING_AFTER_MS);
    expect(h.pings).toHaveLength(1);
    h.keepWarm.noteTurnStarted("t1");
    expect(h.aborted()).toBe(true);
    expect(h.keepWarm.status("t1")).toEqual({ state: "warm", until: expect.any(Number) });
    await h.settle(WARM);
    // the ping that ran is booked; the turn decides what comes next
    expect(h.booked).toHaveLength(1);
    await h.advance(2 * 60 * MIN);
    expect(h.pings).toHaveLength(1);
    h.state.manual = false;
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(PING_AFTER_MS);
    expect(h.pings).toHaveLength(2);
  });

  it("ends a live window quietly: its timer, a ping in flight and the held session all go", async () => {
    const h = harness();
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(PING_AFTER_MS);
    expect(h.keepWarm.status("t1")).toHaveProperty("last");
    h.keepWarm.cancelThread("t1");
    expect(h.keepWarm.status("t1")).toBeUndefined();
    expect(h.liveTimers()).toBe(0);
    expect(h.holds.at(-1)).toBeNull();
    h.state.manual = true;
    h.keepWarm.noteTurnCompleted(T, BIG);
    expect(h.keepWarm.status("t1")).not.toHaveProperty("last");
    await h.advance(PING_AFTER_MS);
    h.keepWarm.cancelThread("t1");
    expect(h.aborted()).toBe(true);
    await h.settle(WARM);
    await h.advance(3 * 60 * MIN);
    expect(h.keepWarm.status("t1")).toBeUndefined();
    expect(h.pings).toHaveLength(2);
    expect(h.booked).toHaveLength(2);
    expect(h.holds.at(-1)).toBeNull();
  });

  it("asks a busy bot again a minute later while the cache is still warm, then gives up", async () => {
    const h = harness();
    h.state.busy = true;
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(PING_AFTER_MS + BUSY_RETRY_MS * 3);
    expect(h.pings).toEqual([]);
    h.state.busy = false;
    await h.advance(BUSY_RETRY_MS);
    expect(h.pings).toHaveLength(1);

    const stuck = harness();
    stuck.state.busy = true;
    stuck.keepWarm.noteTurnCompleted(T, BIG);
    await stuck.advance(CACHE_TTL_MS);
    expect(stuck.pings).toEqual([]);
    expect(stuck.keepWarm.status("t1")).toBeUndefined();
    expect(stuck.liveTimers()).toBe(0);
  });

  it("stops at the spend cap, and when the engine is no longer eligible", async () => {
    const capped = harness();
    capped.keepWarm.noteTurnCompleted(T, BIG);
    capped.state.overBudget = true;
    await capped.advance(PING_AFTER_MS);
    expect(capped.pings).toEqual([]);
    expect(capped.keepWarm.status("t1")).toMatchObject({ state: "stopped", stopped: expect.stringContaining("spend limit") });

    const gone = harness();
    gone.keepWarm.noteTurnCompleted(T, BIG);
    gone.state.ineligible = "the thread was deleted";
    await gone.advance(PING_AFTER_MS);
    expect(gone.pings).toEqual([]);
    expect(gone.keepWarm.status("t1")).toEqual({ state: "stopped", stopped: "the thread was deleted" });
  });

  it("ends windows on bot deletion, a switch-off and quit, releasing the session", async () => {
    const h = harness();
    h.keepWarm.noteTurnCompleted(T, BIG);
    h.keepWarm.noteTurnCompleted({ ...T, threadId: "t2" }, BIG);
    h.keepWarm.noteTurnCompleted({ threadId: "t3", botId: "b2", instanceId: "claude" }, BIG);
    h.keepWarm.cancelBot("b1");
    expect(h.keepWarm.status("t1")).toBeUndefined();
    expect(h.keepWarm.status("t2")).toBeUndefined();
    expect(h.keepWarm.status("t3")).toMatchObject({ state: "warm" });
    h.state.windowMs = null;
    h.keepWarm.refresh();
    expect(h.keepWarm.status("t3")).toBeUndefined();
    h.state.windowMs = 60 * MIN;
    h.keepWarm.noteTurnCompleted(T, BIG);
    h.keepWarm.dispose();
    expect(h.holds.filter((until) => until === null)).toHaveLength(4);
    await h.advance(3 * 60 * MIN);
    expect(h.pings).toEqual([]);
    expect(h.liveTimers()).toBe(0);
    // a disposed keep-warm arms nothing new
    h.keepWarm.noteTurnCompleted(T, BIG);
    expect(h.liveTimers()).toBe(0);
  });

  it("a window shorter than the ping delay just ends", async () => {
    const h = harness();
    h.state.windowMs = 30 * MIN;
    h.keepWarm.noteTurnCompleted(T, BIG);
    expect(h.keepWarm.status("t1")).toEqual({ state: "warm", until: expect.any(Number) });
    await h.advance(60 * MIN);
    expect(h.pings).toEqual([]);
    expect(h.holds).toEqual([expect.any(Number), null]);
  });

  it.each([
    ["engine", { ...T, instanceId: "claude-two" }],
    ["room speaker", { ...T, botId: "another-bot" }],
  ] as const)("resets the window when the %s changes on the same thread", async (_kind, replacement) => {
    const held: Array<{ target: KeepWarmTarget; until: number | null }> = [];
    const tracking = harness({
      hold: (target, until) => { held.push({ target, until }); },
    });
    tracking.keepWarm.noteTurnCompleted(T, BIG);
    tracking.keepWarm.noteTurnStarted(T.threadId);
    tracking.keepWarm.noteTurnCompleted(replacement, BIG);
    expect(held).toEqual([
      { target: T, until: expect.any(Number) },
      { target: T, until: null },
      { target: replacement, until: expect.any(Number) },
    ]);
    tracking.keepWarm.dispose();
  });

  it("does not show the previous target's ping as the replacement's last ping", async () => {
    const h = harness();
    h.keepWarm.noteTurnCompleted(T, BIG);
    await h.advance(PING_AFTER_MS);
    expect(h.keepWarm.status("t1")?.last).toBeDefined();
    h.keepWarm.noteTurnStarted(T.threadId);
    h.keepWarm.noteTurnCompleted({ ...T, instanceId: "claude-two" }, BIG);
    expect(h.keepWarm.status("t1")?.last).toBeUndefined();
    h.keepWarm.dispose();
  });
});

describe("keep-warm busy scope", () => {
  // The bot's turn runs in t1; g1 is a room with a speaker at work.
  const busy = {
    thread: (botId: string, threadId: string) => botId === "b1" && threadId === "t1",
    room: (threadId: string) => threadId === "g1",
  };

  it("waits for the thread's own turn and for its room's turn", () => {
    expect(keepWarmBusy(T, busy)).toBe(true);
    expect(keepWarmBusy({ ...T, threadId: "g1" }, busy)).toBe(true);
    expect(keepWarmBusy({ ...T, botId: "b2" }, busy)).toBe(false);
  });

  it("does not wait for a turn in another thread of the same bot", () => {
    expect(keepWarmBusy({ ...T, threadId: "t2" }, busy)).toBe(false);
  });

  it("pings a thread whose bot works in another thread, instead of retrying until the window ends", async () => {
    const h = harness({ busy: (target) => keepWarmBusy(target, busy) });
    h.keepWarm.noteTurnCompleted({ ...T, threadId: "t2" }, BIG);
    await h.advance(PING_AFTER_MS);
    expect(h.pings).toHaveLength(1);
    expect(h.keepWarm.status("t2")).toMatchObject({ state: "warm", last: { read: 154_000 } });
  });
});

describe("keep-warm setting", () => {
  it("is on with a 3h window by default and validates a patch", () => {
    expect(cacheKeepWarmSettings({})).toEqual({ enabled: true, windowMinutes: 180 });
    expect(cacheKeepWarmSettings({ cacheKeepWarm: { enabled: false, windowMinutes: 360 } })).toEqual({ enabled: false, windowMinutes: 360 });
    expect(cacheKeepWarmSettings({ cacheKeepWarm: { enabled: true, windowMinutes: 360 } })).toEqual({ enabled: true, windowMinutes: 360 });
    expect(parseConfigPatch({ cacheKeepWarm: { enabled: true, windowMinutes: 180 } })).toEqual({ cacheKeepWarm: { enabled: true, windowMinutes: 180 } });
    expect(() => parseConfigPatch({ cacheKeepWarm: { enabled: true, windowMinutes: 5 } })).toThrow();
    expect(() => parseConfigPatch({ cacheKeepWarm: { enabled: "yes" } })).toThrow();
  });
});
