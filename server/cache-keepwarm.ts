// Prompt-cache keep-warm for bot threads.
//
// Ported from the design of Cache Tax (MIT, Copyright (c) 2026 Karan Bansal,
// https://github.com/karanb192/claude-code-mods, hooks/register.ts): bots run
// Claude Code with project-only settings, so a person's own Claude Code
// plugins never reach them. A bot that sits idle past the provider's cache
// lifetime with a big context pays to re-write all of it on the next
// message; a cheap cache read every ~50 idle minutes keeps it warm instead.
//
// After each completed turn of a thread whose context is big enough to
// matter (MIN_CONTEXT_TOKENS), a bounded window is armed (the setting's
// "for", 3h by default). While the thread is idle inside it, ONE ping is
// sent per idle stretch, PING_AFTER_MS after the last request: a tool-less
// request forked from the thread's live session (the driver's
// cacheKeepWarm.ping), which never changes the conversation. Its usage is
// read after every ping, and the window stops for good if the ping read
// nothing from the cache or wrote at least a tenth of what it read (the
// cache was already gone, so pinging again would only pay to re-write it).
// It also stops at its deadline, on a failed ping, at the spend cap and when
// the account's usage limit refuses a ping. There is no polling loop: one
// timer per window, re-armed after each ping and each turn.
//
// Only engines whose prompt cache lives an hour: a subscription (Pro/Max)
// login. A metered API key's main cache lives five minutes by default, and a
// ping every four minutes costs more than the one re-write it avoids after
// about 50 minutes of idle, so API-key engines are never pinged.
//
// Nothing is persisted. After a restart the live session is gone, and the
// next turn relaunches the CLI with a freshly computed system prompt, which
// misses the cache whatever was warmed; a window that survived a restart
// could only spend money.

import type { CacheWarmPingResult } from "./contracts.ts";
import type { CacheKeepWarmStatus } from "../shared/wire.ts";
import { reportBackgroundError } from "./background-error.ts";

export const CACHE_TTL_MS = 60 * 60_000;
export const PING_AFTER_MS = 50 * 60_000;
/** A busy thread is asked again this much later, while the cache is still warm. */
export const BUSY_RETRY_MS = 60_000;
export const MIN_CONTEXT_TOKENS = 50_000;
export const DEFAULT_WINDOW_MINUTES = 180;
export const MAX_WINDOW_MINUTES = 24 * 60;
/** Cache Tax's stop rule: a warm ping writes only its own few tokens. */
export const MAX_WRITE_RATIO = 0.1;
/** 2026-11-04: cold pings in a row (any thread) that switch keep-warm off
 * for a while. Measured on an organization server: 15 pings in two days,
 * every one read nothing from the cache and re-wrote 55k-128k tokens (about
 * 22 USD of subscription usage for zero hits). One cold ping per window was
 * already the rule; a fresh window on every big turn still paid that miss
 * again and again. After this many misses in a row for a bot, or across the
 * server, no window is armed until COLD_PAUSE_MS has passed or a ping hits. */
export const COLD_PINGS_PER_BOT = 2;
export const COLD_PINGS_SERVER = 3;
export const COLD_PAUSE_MS = 24 * 60 * 60_000;

export interface KeepWarmTarget {
  threadId: string;
  botId: string;
  instanceId: string;
}

export type KeepWarmPingResult = CacheWarmPingResult;

/** The status a client shows, per thread (shared/wire.ts). */
export type KeepWarmStatus = CacheKeepWarmStatus;

export interface KeepWarmDeps {
  now: () => number;
  /** one-shot timer; the window never keeps more than one */
  after: (ms: number, fn: () => void) => { cancel: () => void };
  /** the window this bot's threads get, or null when keep-warm is off for it */
  windowMs: (botId: string) => number | null;
  /** why this target cannot be warmed now (engine not on a subscription,
   * thread gone, engine without keep-warm), or null when it can */
  ineligible: (target: KeepWarmTarget) => string | null;
  /** a turn is running in this thread (keepWarmBusy) */
  busy: (target: KeepWarmTarget) => boolean;
  /** the workspace's spend cap is reached */
  overBudget: () => boolean;
  ping: (target: KeepWarmTarget, signal: AbortSignal) => Promise<KeepWarmPingResult>;
  /** keep the live session open until `until`, or release it (null) */
  hold: (target: KeepWarmTarget, until: number | null) => void;
  /** book a ping's usage in the ledger (spend tracking and the cap) */
  book: (target: KeepWarmTarget, result: Extract<KeepWarmPingResult, { ok: true }>) => void;
  /** a thread's status changed */
  changed: (target: KeepWarmTarget) => void;
  /** one server log line (ids, counts and reasons, never prompt content);
   * console.warn when absent */
  log?: (line: string) => void;
}

interface Window {
  target: KeepWarmTarget;
  deadline: number;
  /** the last request that refreshed the cache: a turn's end or a warm ping */
  lastRequestAt: number;
  pending: { cancel: () => void } | null;
  nextPingAt: number | null;
  inflight: AbortController | null;
  /** a turn is running: no timer until it completes */
  paused: boolean;
  /** A ping that read and wrote nothing is a failed request: one retry is allowed. */
  zeroPings: number;
}

export function fmtTokens(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

/** A ping that read the prefix and wrote only its own message. */
export function pingWasWarm(read: number, write: number): boolean {
  return read > 0 && write < MAX_WRITE_RATIO * read;
}

/** Whether a ping of this thread must wait. A ping forks its own session
 * from the thread's, so only the thread's own turn (or its room's) holds it
 * back: a turn in another thread of the same bot does not. */
export function keepWarmBusy(
  target: KeepWarmTarget,
  busy: { thread: (botId: string, threadId: string) => boolean; room: (threadId: string) => boolean },
): boolean {
  return busy.thread(target.botId, target.threadId) || busy.room(target.threadId);
}

export function createCacheKeepWarm(deps: KeepWarmDeps) {
  // 2026-12-10 [D-20261210-015]: keep-warm said nothing in the server log, so
  // two days without a single ping could not be told apart from a pause, an
  // ineligible engine or a failing ping. Each ping, each stop with its
  // reason, each pause and each reason a bot cannot be warmed is one line.
  const log = deps.log ?? ((line: string) => console.warn(line));
  const who = (target: KeepWarmTarget) => `thread ${target.threadId.slice(0, 8)} (bot ${target.botId})`;
  /** the last ineligibility or pause said per bot, so a busy bot logs it once */
  const saidWhy = new Map<string, string>();
  const sayOnce = (botId: string, line: string) => {
    if (saidWhy.get(botId) === line) return;
    saidWhy.set(botId, line);
    if (saidWhy.size > 500) saidWhy.delete(saidWhy.keys().next().value!);
    log(line);
  };
  const windows = new Map<string, Window>();
  const lastPing = new Map<string, { target: KeepWarmTarget; ping: NonNullable<KeepWarmStatus["last"]> }>();
  const stoppedWhy = new Map<string, string>();
  let disposed = false;
  /** Cold pings in a row, per bot and server-wide; a warm ping clears both. */
  const coldByBot = new Map<string, { count: number; at: number }>();
  let coldServer = { count: 0, at: 0 };
  const coldPause = (botId: string): string | null => {
    const now = deps.now();
    const bot = coldByBot.get(botId);
    if (bot && bot.count >= COLD_PINGS_PER_BOT && now - bot.at < COLD_PAUSE_MS) {
      return `keep-warm is paused for this bot: its last ${bot.count} pings found the cache already gone`;
    }
    if (coldServer.count >= COLD_PINGS_SERVER && now - coldServer.at < COLD_PAUSE_MS) {
      return `keep-warm is paused on this server: its last ${coldServer.count} pings found the cache already gone`;
    }
    return null;
  };
  const noteCold = (botId: string, cold: boolean) => {
    if (!cold) {
      coldByBot.delete(botId);
      coldServer = { count: 0, at: 0 };
      return;
    }
    const now = deps.now();
    const bot = coldByBot.get(botId);
    const botCount = (bot && now - bot.at < COLD_PAUSE_MS ? bot.count : 0) + 1;
    coldByBot.set(botId, { count: botCount, at: now });
    coldServer = { count: (now - coldServer.at < COLD_PAUSE_MS ? coldServer.count : 0) + 1, at: now };
    if (botCount === COLD_PINGS_PER_BOT) log(`cache keep-warm: paused ${COLD_PAUSE_MS / 3_600_000} h for bot ${botId}: its last ${botCount} pings found the cache already gone`);
    if (coldServer.count === COLD_PINGS_SERVER) log(`cache keep-warm: paused ${COLD_PAUSE_MS / 3_600_000} h on this server: its last ${coldServer.count} pings found the cache already gone`);
  };

  const disarm = (w: Window) => {
    w.pending?.cancel();
    w.pending = null;
    w.nextPingAt = null;
  };

  /** Ends a window. A reason is kept for the status until the next turn. */
  const end = (w: Window, why: string | null) => {
    disarm(w);
    w.inflight?.abort();
    w.inflight = null;
    if (windows.get(w.target.threadId) === w) windows.delete(w.target.threadId);
    if (why) {
      stoppedWhy.set(w.target.threadId, why);
      log(`cache keep-warm: ${who(w.target)} stopped: ${why.slice(0, 200)}`);
    }
    deps.hold(w.target, null);
    deps.changed(w.target);
  };

  const arm = (w: Window) => {
    disarm(w);
    if (disposed || w.paused || windows.get(w.target.threadId) !== w) return;
    const now = deps.now();
    if (now >= w.deadline) return end(w, null);
    // A cold cache is never pinged: that would pay the re-write it avoids.
    const untilCold = w.lastRequestAt + CACHE_TTL_MS - now;
    if (untilCold <= 0) return end(w, null);
    const due = Math.max(1000, w.lastRequestAt + PING_AFTER_MS - now);
    const delay = Math.min(w.deadline - now, untilCold, due);
    w.nextPingAt = now + due < w.deadline && due < untilCold ? now + due : null;
    w.pending = deps.after(delay, () => { void ping(w).catch(reportBackgroundError); });
    deps.changed(w.target);
  };

  const ping = async (w: Window) => {
    w.pending = null;
    if (disposed || w.paused || windows.get(w.target.threadId) !== w) return;
    const now = deps.now();
    if (now >= w.deadline || now - w.lastRequestAt >= CACHE_TTL_MS) return end(w, null);
    // The timer fired early for this stretch (a turn re-armed it): wait more.
    if (now - w.lastRequestAt < PING_AFTER_MS - 1000) return arm(w);
    if (deps.windowMs(w.target.botId) === null) return end(w, null);
    const ineligible = deps.ineligible(w.target);
    if (ineligible) return end(w, ineligible);
    if (deps.overBudget()) return end(w, "the workspace's monthly spend limit is reached");
    if (deps.busy(w.target)) return retryLater(w, now);
    const controller = new AbortController();
    w.inflight = controller;
    let result: KeepWarmPingResult;
    try {
      result = await deps.ping(w.target, controller.signal);
    } catch (error) {
      result = { ok: false, reason: `the ping failed: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (w.inflight === controller) w.inflight = null;
    // Whatever happened to the window meanwhile, a ping that ran is booked.
    if (result.ok) {
      try { deps.book(w.target, result); } catch { /* bookkeeping never fails the window */ }
    }
    if (disposed || windows.get(w.target.threadId) !== w || controller.signal.aborted) return;
    if (!result.ok) {
      if (result.busy) return retryLater(w, deps.now());
      return end(w, result.reason);
    }
    const warm = pingWasWarm(result.cacheRead, result.cacheWrite);
    log(`cache keep-warm: ${who(w.target)} ping read ${fmtTokens(result.cacheRead)} wrote ${fmtTokens(result.cacheWrite)} tokens (${warm ? "warm" : "cold"})`);
    lastPing.set(w.target.threadId, {
      target: { ...w.target },
      ping: { at: now, read: result.cacheRead, write: result.cacheWrite, costUsd: result.costUsd },
    });
    if (!warm && result.cacheRead === 0 && result.cacheWrite === 0 && w.zeroPings === 0) {
      // An empty ping never happened for real. Retry once, and do not count it as a cold miss.
      w.zeroPings += 1;
      return retryLater(w, now);
    }
    noteCold(w.target.botId, !warm);
    if (!warm) {
      return end(w, `the ping read ${fmtTokens(result.cacheRead)} and wrote ${fmtTokens(result.cacheWrite)} tokens: the cache was already gone`);
    }
    w.zeroPings = 0;
    w.lastRequestAt = now;
    arm(w);
  };

  /** A busy thread is asked again in a minute, while the cache is still warm. */
  const retryLater = (w: Window, now: number) => {
    disarm(w);
    const untilCold = w.lastRequestAt + CACHE_TTL_MS - now;
    if (untilCold <= BUSY_RETRY_MS || now + BUSY_RETRY_MS >= w.deadline) return end(w, null);
    w.nextPingAt = now + BUSY_RETRY_MS;
    w.pending = deps.after(BUSY_RETRY_MS, () => { void ping(w).catch(reportBackgroundError); });
    deps.changed(w.target);
  };

  return {
    /** A turn started in this thread: no ping while it runs. */
    noteTurnStarted(threadId: string): void {
      const w = windows.get(threadId);
      if (!w) return;
      w.paused = true;
      disarm(w);
      w.inflight?.abort();
      w.inflight = null;
      deps.changed(w.target);
    },

    /** A turn completed: arm (or extend) the thread's window when it qualifies. */
    noteTurnCompleted(target: KeepWarmTarget, turn: { ok: boolean; stopReason?: string | null; contextTokens?: number }): void {
      if (disposed) return;
      let existing = windows.get(target.threadId);
      const hadStopped = stoppedWhy.delete(target.threadId);
      const windowMs = deps.windowMs(target.botId);
      const quiet = (w: Window | undefined) => {
        const hadLast = lastPing.delete(target.threadId);
        if (w) end(w, null);
        else if (hadStopped || hadLast) deps.changed(target);
      };
      if (windowMs === null || !turn.ok) return quiet(existing);
      if ((turn.contextTokens ?? 0) < MIN_CONTEXT_TOKENS) return quiet(existing);
      const ineligible = deps.ineligible(target);
      if (ineligible) {
        sayOnce(target.botId, `cache keep-warm: bot ${target.botId} is not kept warm: ${ineligible}`);
        return quiet(existing);
      }
      // A bot or engine switch on the same thread: drop the previous target's
      // held session and last-ping status so a ping is never billed or shown
      // against the wrong one.
      const previousPing = lastPing.get(target.threadId);
      if (previousPing && (previousPing.target.botId !== target.botId || previousPing.target.instanceId !== target.instanceId)) {
        lastPing.delete(target.threadId);
      }
      if (existing && (existing.target.botId !== target.botId || existing.target.instanceId !== target.instanceId)) {
        end(existing, null);
        existing = undefined;
      }
      const paused = coldPause(target.botId);
      if (paused) {
        sayOnce(target.botId, `cache keep-warm: bot ${target.botId}: ${paused}`);
        quiet(existing);
        stoppedWhy.set(target.threadId, paused);
        return deps.changed(target);
      }
      saidWhy.delete(target.botId);
      const now = deps.now();
      const w: Window = existing ?? { target, deadline: 0, lastRequestAt: now, pending: null, nextPingAt: null, inflight: null, paused: false, zeroPings: 0 };
      w.target = target;
      w.deadline = now + windowMs;
      w.lastRequestAt = now;
      w.paused = false;
      w.zeroPings = 0;
      windows.set(target.threadId, w);
      deps.hold(target, w.deadline);
      arm(w);
    },

    /** The thread's window ends quietly: a turn the person did not start
     * runs in it. Without a live window nothing changes, so why the last
     * one stopped, and its last ping, stay on show until the person's turn. */
    cancelThread(threadId: string): void {
      const w = windows.get(threadId);
      if (!w) return;
      stoppedWhy.delete(threadId);
      lastPing.delete(threadId);
      end(w, null);
    },

    /** The bot was deleted, or its keep-warm was switched off. */
    cancelBot(botId: string): void {
      for (const w of windows.values()) if (w.target.botId === botId) end(w, null);
    },

    /** The workspace setting changed: windows of bots now off end. */
    refresh(): void {
      for (const w of windows.values()) if (deps.windowMs(w.target.botId) === null) end(w, null);
    },

    status(threadId: string): KeepWarmStatus | undefined {
      const w = windows.get(threadId);
      const last = lastPing.get(threadId)?.ping;
      if (w) {
        return {
          state: "warm",
          until: w.deadline,
          ...(w.nextPingAt !== null && !w.paused ? { nextPingAt: w.nextPingAt } : {}),
          ...(last ? { last } : {}),
        };
      }
      const why = stoppedWhy.get(threadId);
      return why ? { state: "stopped", stopped: why, ...(last ? { last } : {}) } : undefined;
    },

    /** App quit: every timer and in-flight ping goes, and every hold. */
    dispose(): void {
      disposed = true;
      for (const w of windows.values()) {
        disarm(w);
        w.inflight?.abort();
        deps.hold(w.target, null);
      }
      windows.clear();
    },
  };
}

export type CacheKeepWarm = ReturnType<typeof createCacheKeepWarm>;

export interface KeepWarmTurnsDeps {
  keepWarm: Pick<CacheKeepWarm, "noteTurnStarted" | "noteTurnCompleted" | "cancelThread">;
  /** the bot a thread's turn runs for, while it exists */
  botFor: (threadId: string) => { id: string } | null;
  /** the turn starting in this thread is not the person's own: a routine run
   * (a scheduled one, a wait's follow-up in the chat it was asked in) or
   * another automation started it */
  automated: (threadId: string) => boolean;
}

/** Follows a thread's turns for keep-warm: which thread, bot and engine the
 * turn that just ended ran on, and how big its context was.
 *
 * Only the person's own turn arms the window. A turn the server started ends
 * whatever window the thread had: nobody is waiting behind it, and before,
 * the window sat paused under it for good (no completion ever armed it
 * again) with its session held. The verdict is taken when the turn starts,
 * from that turn's own request, never afterwards from the runs a thread
 * once held: a wait's follow-up runs in the person's chat, and that finished
 * run used to keep the chat from ever being warmed again. */
export function createKeepWarmTurns(deps: KeepWarmTurnsDeps) {
  const targets = new Map<string, KeepWarmTarget>();
  const context = new Map<string, number>();
  return {
    targets,
    context,
    contextMeasured(threadId: string, tokens: number): void {
      context.set(threadId, tokens);
    },
    turnStarted(threadId: string, instanceId: string | undefined): void {
      context.delete(threadId);
      const bot = deps.botFor(threadId);
      if (bot && instanceId && !deps.automated(threadId)) {
        targets.set(threadId, { threadId, botId: bot.id, instanceId });
      } else {
        targets.delete(threadId);
        deps.keepWarm.cancelThread(threadId);
      }
      deps.keepWarm.noteTurnStarted(threadId);
    },
    turnCompleted(threadId: string, turn: { ok: boolean; stopReason?: string | null }): void {
      const target = targets.get(threadId);
      const contextTokens = context.get(threadId);
      targets.delete(threadId);
      context.delete(threadId);
      if (!target) return;
      deps.keepWarm.noteTurnCompleted(target, { ...turn, contextTokens });
    },
  };
}
