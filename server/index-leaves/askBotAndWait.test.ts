import { afterEach, describe, expect, it, vi } from "vitest";

import { createLimitTakeovers } from "../usage/limit-takeovers.ts";
import { enterGlobalTurn } from "../turns/global-turn-limit.ts";
import { createAskBotAndWait } from "./askBotAndWait.ts";
import { touchPlaceWaits } from "./noteSandboxClusterWait.ts";

// #4878: a routine's verification step, run as a part on an engine inside
// its 5-hour usage window, hard-stopped: the waiter took the refused turn
// for the part's failure while the usage-limit failover was already
// carrying the same part to the next engine of the chain in that thread.
function host(grace = 1_000) {
  const listeners = new Set<(event: Record<string, unknown>) => void>();
  const takeovers = createLimitTakeovers();
  const started: string[] = [];
  const h = {
    bus: { subscribe: (fn: (event: Record<string, unknown>) => void) => { listeners.add(fn); return () => listeners.delete(fn); } },
    store: { bot: (id: string) => ({ id, name: "Marc" }) },
    peerThreadFor: () => "t-part",
    awaitedAsks: new Set(),
    isUnattended: () => true,
    peerSpeaker: () => ({ origin: "person" }),
    shouldIgnoreProviderEvent: () => false,
    stoppedTurnText: (_threadId: string, _turnId: string, _cause: unknown, stopReason?: string) => `The turn did not complete (${stopReason}): You've hit your limit · resets 3pm`,
    startTurn: async (_botId: string, message: string) => { started.push(message); },
    ASK_BOT_TIMEOUT_MS: 60_000,
    LIMIT_TAKEOVER_GRACE_MS: grace,
    limitTakeovers: takeovers,
  };
  // the main runtime subscriber reads the failure first (turnFailed), as on the server
  const emit = (event: Record<string, unknown>, takenOver = false) => {
    if (takenOver) takeovers.note("t-part", event.turnId as string);
    for (const listener of listeners) listener({ threadId: "t-part", ...event });
  };
  const ask = createAskBotAndWait(() => h);
  return { deps: h, ask: (options = {}) => ask("bot-1", "verify the plan", 0, "bot-1", "t-run", "t-part", { timeoutMs: 60_000, selfRelay: true, ...options }) as Promise<{ status: string; text: string }>, emit, started };
}

afterEach(() => { vi.useRealTimers(); });

describe("askBotAndWait and the usage-limit failover (#4878)", () => {
  it("waits for the next engine the failover carried the work to, and returns its result", async () => {
    const h = host();
    const outcome = h.ask();
    await Promise.resolve();
    h.emit({ type: "turn.completed", turnId: "turn-1", ok: false, stopReason: "quota" }, true);
    h.emit({ type: "turn.started", turnId: "turn-2" });
    h.emit({ type: "item.completed", itemType: "assistant_text", turnId: "turn-2", text: "Plan verified: 3 agreements." });
    h.emit({ type: "turn.completed", turnId: "turn-2", ok: true });
    await expect(outcome).resolves.toEqual({ status: "reply", text: "Plan verified: 3 agreements." });
    expect(h.started).toHaveLength(1);
  });

  it("ends with the refusal when no engine took the work on within the grace", async () => {
    vi.useFakeTimers();
    const h = host(1_000);
    const outcome = h.ask();
    await Promise.resolve();
    h.emit({ type: "turn.completed", turnId: "turn-1", ok: false, stopReason: "quota" }, true);
    await vi.advanceTimersByTimeAsync(1_001);
    await expect(outcome).resolves.toEqual({ status: "failed", text: "The turn did not complete (quota): You've hit your limit · resets 3pm" });
  });

  it("a failure the failover did not take is the outcome at once", async () => {
    const h = host();
    const outcome = h.ask();
    await Promise.resolve();
    h.emit({ type: "turn.completed", turnId: "turn-1", ok: false, stopReason: "error" });
    await expect(outcome).resolves.toMatchObject({ status: "failed" });
  });
});

it.each([
  ["gives its only slot to the bot it waits for", {}, true],
  ["keeps its only slot when it goes on without the answer", { detached: true }, false],
])("a bot %s", async (_what, options, runs) => {
  const h = host();
  Object.assign(h.deps.store, { appendMessage: () => ({ id: "row" }), removeMessage: () => {} });
  const server = Object.assign(h.deps, {
    sandboxWakeNoted: new Map(),
    cfg: { threads: { maxGlobalTurns: 1 } },
    turnSpeakerPrincipals: new Map([["t-run", "one"], ["t-part", "one"]]),
    activeInternalGenerationByThread: new Map([["t-run", "parent"]]),
    watchdog: { peek: () => ({ waitingOnHuman: false }), setWaitingOnComputer: () => {} },
    coordinator: { outstandingDirect: () => [], node: () => undefined },
  });
  const end = await enterGlobalTurn(server, "t-run", "parent", () => true);
  const reply = h.ask(options);
  try {
    const slot = enterGlobalTurn(server, "t-part", "child", () => true);
    expect(typeof slot === "function").toBe(runs);
    end?.();
    (await slot)?.();
  } finally {
    h.emit({ type: "turn.completed", turnId: "child", ok: true });
    await reply;
    end?.();
  }
  expect(server.awaitedAsks.size).toBe(0);
});

it("does not charge a Heavy expert for time queued behind another turn", async () => {
  vi.useFakeTimers();
  const h = host();
  const result = h.ask({ workBudget: true });
  const [ask] = h.deps.awaitedAsks as Set<{ capacityWait?(waiting: boolean): void }>;
  await vi.advanceTimersByTimeAsync(10_000);
  ask.capacityWait?.(true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(h.deps.awaitedAsks.size).toBe(1);
  ask.capacityWait?.(false);
  await vi.advanceTimersByTimeAsync(49_999);
  expect(h.deps.awaitedAsks.size).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(result).resolves.toMatchObject({ status: "timeout" });
});

it("a part its caller waits on in a tool call still ends its wait on time in line", async () => {
  vi.useFakeTimers();
  const h = host();
  const result = h.ask();
  const [ask] = h.deps.awaitedAsks as Set<{ capacityWait?(waiting: boolean): void }>;
  ask.capacityWait?.(true);
  await vi.advanceTimersByTimeAsync(60_000);
  await expect(result).resolves.toMatchObject({ status: "timeout" });
});

/** The ask above on a server whose one place another conversation holds. */
async function behindAnotherTurn(options = {}) {
  vi.useFakeTimers();
  const h = host(1_000);
  Object.assign(h.deps.store, { appendMessage: () => ({ id: "row" }), removeMessage: () => {} });
  const parked = new Map<string, boolean>();
  const held = new Map<string, number>();
  const progressed: string[] = [];
  const server: Record<string, any> = Object.assign(h.deps, {
    sandboxWakeNoted: new Map(), cfg: { threads: { maxGlobalTurns: 1 } },
    turnSpeakerPrincipals: new Map(), joinPerson: () => "one",
    watchdog: { peek: () => undefined, setWaitingOnComputer: (thread: string, waiting: boolean) => { parked.set(thread, waiting); } },
    coordinator: { node: () => undefined, progress: (thread: string) => { progressed.push(thread); } },
    routines: { holdRunLimit: (thread: string) => {
      held.set(thread, (held.get(thread) ?? 0) + 1);
      return () => { held.set(thread, held.get(thread)! - 1); };
    } },
  });
  const end = await enterGlobalTurn(server, "t-other", "other", () => true) as () => void;
  const settled = vi.fn();
  const result = h.ask(options);
  void result.then(settled);
  let current = true;
  const queue = () => enterGlobalTurn(server, "t-part", "child", () => current);
  return { ...h, server, end, result, settled, queue, stop: () => { current = false; }, parked, held, progressed };
}
const refused = { type: "turn.completed", turnId: "turn-1", ok: false, stopReason: "quota" };

it("the engine that took the work over may wait for a place longer than the grace", async () => {
  const h = await behindAnotherTurn();
  h.emit(refused, true);
  const slot = h.queue();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(h.settled).not.toHaveBeenCalled();
  h.end();
  (await slot);
  h.emit({ type: "turn.started", turnId: "turn-2" });
  h.emit({ type: "item.completed", itemType: "assistant_text", turnId: "turn-2", text: "Done on the next engine." });
  h.emit({ type: "turn.completed", turnId: "turn-2", ok: true });
  await expect(h.result).resolves.toEqual({ status: "reply", text: "Done on the next engine." });
});

it.each(["gets its place and never starts", "is stopped in line"])("the refusal is still the answer when the next engine's turn %s", async (what) => {
  const h = await behindAnotherTurn();
  await vi.advanceTimersByTimeAsync(0);
  h.emit(refused, true);
  await vi.advanceTimersByTimeAsync(600);
  void h.queue();
  await vi.advanceTimersByTimeAsync(10_000);
  if (what === "is stopped in line") h.stop(); else h.end();
  await vi.advanceTimersByTimeAsync(300);
  expect(h.settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(300);
  await expect(h.result).resolves.toMatchObject({ status: "failed" });
});

it("a caller held on a part in line is not silent, stalled or out of its run's time meanwhile", async () => {
  const h = await behindAnotherTurn({ workBudget: true });
  const slot = h.queue();
  expect([h.parked.get("t-run"), h.held.get("t-run"), h.held.get("t-part")]).toEqual([true, 1, 1]);
  touchPlaceWaits(h.server);
  expect(h.progressed.sort()).toEqual(["t-part", "t-run"]);
  h.end();
  await slot;
  expect([h.parked.get("t-run"), h.held.get("t-run"), h.held.get("t-part")]).toEqual([false, 0, 0]);
  h.progressed.length = 0;
  touchPlaceWaits(h.server);
  expect(h.progressed).toEqual([]);
});

it("a caller whose wait ended first is let go too, and a detached one never held", async () => {
  const h = await behindAnotherTurn();
  void h.queue();
  await vi.advanceTimersByTimeAsync(60_000);
  await expect(h.result).resolves.toMatchObject({ status: "timeout" });
  expect([h.parked.get("t-run"), h.held.get("t-run")]).toEqual([false, 0]);
  vi.useRealTimers();
  const d = await behindAnotherTurn({ detached: true });
  void d.queue();
  expect([d.parked.has("t-run"), d.held.has("t-run")]).toEqual([false, false]);
  d.end();
});
