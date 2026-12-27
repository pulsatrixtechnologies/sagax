import { createLimitFailoverHost } from "../usage/limit-failover-host.ts";
import { LimitFailoverStore } from "../usage/limit-failover.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openSafetyHold, resetSafetyReviewForTests, safetyHoldOpen } from "../safety/safety-review.ts";
import { activeEngineRefusal, clearEngineRefusal, noteEngineRefusal } from "../engines/engine-refusals.ts";
import { limitKindOf } from "../usage/limit-reset-time.ts";
import { createLimitTakeovers } from "../usage/limit-takeovers.ts";
import { createLostEngineAccess, type LostEngineAccessBook } from "../engines/lost-engine-access.ts";
import { classifyRoutineFailure } from "../routines/routine-recovery.ts";
import { handleTurnCompleted } from "./turn-completed.ts";
import { failedTurnTool } from "../../shared/failed-turn.ts";
import { shouldEmptyResponseRetry } from "../empty-response-retry.ts";
import { createUnfinishedTurnGuard, decideUnfinishedTurn } from "../turns/unfinished-turn.ts";
import { TurnStops, turnFailureCause } from "../turns/turn-outcome.ts";
import { createScheduleUnfinishedTurn } from "../index-leaves/scheduleUnfinishedTurn.ts";
import { bindUsageTurnFieldsEnabled, clearTurnSendFacts, noteTurnSendFacts } from "../usage/usage-turn-fields.ts";

/** A host whose every member is a callable no-op returning undefined. */
function stubHost(): any {
  const noop: any = new Proxy(function () {}, {
    get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
    apply: () => undefined,
  });
  return noop;
}

afterEach(() => resetSafetyReviewForTests());

describe("handleTurnCompleted safety holds in a room", () => {
  it("keeps the hold of bot B when bot A ends its turn in the same room thread", () => {
    const threadId = "room-thread";
    const a = openSafetyHold(60_000, { threadId, botId: "bot-a" });
    const b = openSafetyHold(60_000, { threadId, botId: "bot-b" });
    a.answer.catch(() => {});
    b.answer.catch(() => {});
    // In a room the turn has no direct bot, only a speaker.
    const ctx = { bot: undefined, group: { id: "g" }, speaker: { botId: "bot-a" }, pushMessage: () => {}, completedTurnId: "t1" };
    try {
      handleTurnCompleted({ type: "turn.completed", threadId, turnId: "t1", ok: true }, ctx, stubHost());
    } catch {
      // later steps of the handler are not under test
    }
    expect(safetyHoldOpen(a.requestId)).toBe(false);
    expect(safetyHoldOpen(b.requestId)).toBe(true);
  });
});

// #4878: a waiter on the thread (a run_with_engine part) learns that the
// usage-limit failover took the failed turn over, before it reads the failure.
describe("handleTurnCompleted and the usage-limit failover", () => {
  it("notes a turn the failover took over for the caller waiting on its thread", () => {
    const takeovers = createLimitTakeovers();
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const overrides: Record<string, unknown> = {
      limitTakeovers: takeovers,
      limitKindOf: () => "quota",
      limitFailover: new Proxy({}, { get: (_t, prop) => (prop === "turnFailed" ? () => true : noop) }),
    };
    const host = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
    const ctx = { bot: { id: "bot-1", modelSelection: { instanceId: "claude-1", model: "opus" } }, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" };
    try {
      handleTurnCompleted({ type: "turn.completed", threadId: "t-part", turnId: "turn-1", ok: false, stopReason: "quota" }, ctx, host);
    } catch {
      // later steps of the handler are not under test
    }
    expect(takeovers.take("t-part", "turn-1")).toBe(true);
    expect(takeovers.take("t-part", "turn-1")).toBe(false);
  });
});

describe("handleTurnCompleted learned routing", () => {
  function hostWith(record: (facts: Record<string, unknown>) => void, extra: Record<string, unknown> = {}) {
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const store = {
      messagesFor: () => [],
      markTerminalAssistantMessage: () => undefined,
      patchMessage: () => undefined,
      activePath: () => [],
      suggestTaskLink: () => undefined,
      taskByThread: () => undefined,
      addTaskUsage: () => undefined,
      patchTask: () => undefined,
      bot: () => undefined,
      appendMessage: () => undefined,
    };
    const overrides: Record<string, unknown> = {
      store,
      recordLearnedTurn: record,
      bookTurnUsage: () => undefined,
      limitKindOf,
      turnDuration: () => ({ durationMs: 1_200 }),
      turnCounters: () => ({ queueMs: 10, firstResponseMs: 180 }),
      billsEachUse: () => false,
      limitFailoverConfig: () => undefined,
      ...extra,
    };
    return new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
  }

  const bot = { id: "bot-1", name: "Ada", modelSelection: { instanceId: "claude-1", model: "fast" } };

  it("records a settled turn on the model the person chose", () => {
    const recorded: Record<string, unknown>[] = [];
    const host = hostWith((facts) => { recorded.push(facts); });
    const ctx = { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" };
    let failed: unknown;
    try {
      handleTurnCompleted({
        type: "turn.completed", threadId: "t-learn", turnId: "turn-1", ok: true,
        usage: { input: 40, output: 80 },
        models: [{ model: "slow", inputTokens: 1, outputTokens: 1, costUsd: null }],
      }, ctx, host);
    } catch (error) {
      failed = error;
    }
    expect(recorded, failed instanceof Error ? failed.message : "the turn did not call record").toEqual([
      expect.objectContaining({
        threadId: "t-learn",
        instanceId: "claude-1",
        model: "fast",
        promptTokens: 40,
        outputTokens: 80,
        durationMs: 1_200,
        ttftMs: 180,
        ok: true,
        stopped: false,
      }),
    ]);
    expect(recorded[0]).not.toMatchObject({ model: "slow" });
  });

  it("records a rate-limited turn as limited, still on the person's model", () => {
    const recorded: Record<string, unknown>[] = [];
    const host = hostWith((facts) => { recorded.push(facts); });
    const ctx = { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-2" };
    try {
      handleTurnCompleted({
        type: "turn.completed", threadId: "t-limit", turnId: "turn-2", ok: false, stopReason: "rate_limit",
      }, ctx, host);
    } catch {
      // later steps of the handler are not under test
    }
    expect(recorded[0]).toMatchObject({ instanceId: "claude-1", model: "fast", ok: false, limited: "rate_limited", stopped: false });
  });
});

// M-20261129-059: a direct turn that ends with nothing in its conversation
// saying what happened says why in a failed-turn row (the app's error row,
// await_turn's status failed), never an empty answer.
describe("handleTurnCompleted and a turn that ended silent", () => {
  const bot = { id: "bot-1", name: "Ada", modelSelection: { instanceId: "claude", model: "sonnet" } };
  const person = { role: "user", kind: "text", text: "run the status" };

  function settle(event: Record<string, unknown>, rows: unknown[], extra: Record<string, unknown> = {}) {
    const appended: Array<{ threadId: string; message: any }> = [];
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const store = {
      messagesFor: () => rows,
      markTerminalAssistantMessage: () => undefined,
      patchMessage: () => undefined,
      activePath: () => [],
      suggestTaskLink: () => undefined,
      taskByThread: () => undefined,
      addTaskUsage: () => undefined,
      patchTask: () => undefined,
      bot: () => undefined,
      botByThread: () => bot,
      appendMessage: (threadId: string, message: any) => { appended.push({ threadId, message }); return message; },
    };
    const overrides: Record<string, unknown> = {
      store,
      failedTurnTool,
      limitKindOf,
      turnFailureCause: (e: { ok: boolean; stopReason?: string }) => (e.ok ? undefined : e.stopReason),
      readinessFailureClass: () => ({ kind: "other" }),
      ...extra,
    };
    const host = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
    const ctx = { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" };
    try {
      handleTurnCompleted({ type: "turn.completed", threadId: "t-silent", turnId: "turn-1", providerInstanceId: "claude", ...event }, ctx, host);
    } catch {
      // later steps of the handler are not under test
    }
    return appended;
  }

  // #5658: a turn a failed tool stopped is continued once, read through the
  // real settlement: the real turnFailureCause over a real TurnStops, the real
  // scheduleUnfinishedTurn and decideUnfinishedTurn, and a store that keeps
  // the failed-turn row the settlement writes. On a failed turn the cause is
  // never empty (the runtime's error, else the engine's stop token): a plain
  // stop token lets the rows decide; a usage limit, a sign-in refusal or a
  // lost network after the failed tool is not a tool's failure.
  it("continues a turn a failed tool stopped through the real failure cause, and not one a limit or a lost network stopped", async () => {
    type Origin = "user" | "bot";
    async function settleFailed(input: { stopReason: string; runtimeError?: string; origin: Origin; local?: boolean }) {
      const threadId = "t-cause";
      const rows: any[] = [
        { id: "m-1", role: "user", kind: "text", text: "run the status" },
        { id: "a-1", role: "bot", kind: "activity", turnId: "turn-1", tool: { name: "read_file", ok: true } },
        { id: "a-2", role: "bot", kind: "activity", turnId: "turn-1", tool: { name: "use_tool", ok: false, output: "Unknown tool: crm.lookup" } },
      ];
      const stops = new TurnStops();
      stops.note({ type: "turn.started", threadId, turnId: "turn-1" } as any);
      if (input.runtimeError) stops.note({ type: "runtime.error", threadId, turnId: "turn-1", message: input.runtimeError } as any);
      const steps: string[] = [];
      const noop: any = new Proxy(function () {}, {
        get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
        apply: () => undefined,
      });
      const store = {
        messagesFor: () => rows,
        activePath: () => rows,
        appendMessage: (_threadId: string, message: any) => { rows.push({ id: `a-${rows.length + 1}`, ...message }); return message; },
        markTerminalAssistantMessage: () => undefined,
        patchMessage: () => undefined,
        suggestTaskLink: () => undefined,
        taskByThread: () => ({ modelSelection: bot.modelSelection }),
        addTaskUsage: () => undefined,
        patchTask: () => undefined,
        setTaskActivity: () => undefined,
        bot: () => bot,
        botByThread: () => bot,
      };
      const overrides: Record<string, unknown> = {
        ...(input.local ? {
          limitFailover: { dispatchOf: () => ({ local: true }), turnFailed: () => false },
          shouldEmptyResponseRetry, emptyResponseRetry: { take: () => true },
          resendUserMessage: () => steps.push("resent"),
        } : {}),
        store,
        failedTurnTool,
        limitKindOf,
        readinessFailureClass: classifyRoutineFailure,
        turnFailureCause: (event: Parameters<typeof turnFailureCause>[1]) => turnFailureCause(stops, event),
        decideUnfinishedTurn,
        unfinishedTurns: createUnfinishedTurnGuard(),
        continuationHolds: new Set<string>(),
        appendStep: (_dir: unknown, step: { code: string }) => { steps.push(step.code); },
        UNFINISHED_TURN_DELAY_MS: 60_000,
        registry: { get: () => ({ driverKind: "demo-driver", models: [] }) },
        directTurnGenerationByThread: new Map([[threadId, undefined]]),
        directRequestOwners: { get: () => ({ messageId: "m-1", origin: { kind: input.origin } }) },
        scheduleTurnDigest: () => Promise.resolve(),
      };
      const host: any = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
      // the settlement's own call, recorded, then the real check
      const scheduled: Array<{ failureCause?: string; stopReason?: string | null }> = [];
      const schedule = createScheduleUnfinishedTurn(() => host);
      overrides.scheduleUnfinishedTurn = (...args: [string, string, string | undefined, { ok: boolean; stopped: boolean; personTurn: boolean; failureCause?: string; stopReason?: string | null }]) => {
        scheduled.push(args[3]);
        if (input.local && "checkLocal" in args[3] && args[3].checkLocal) {
          steps.push("backup");
          return true;
        }
        return schedule(...args);
      };
      const ctx = { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" };
      handleTurnCompleted({ type: "turn.completed", threadId, turnId: "turn-1", providerInstanceId: "claude", ok: false, stopReason: input.stopReason }, ctx, host);
      // settleDirectTurn runs after the digest promise settles
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      return { steps, scheduled, rows, cause: turnFailureCause(stops, { threadId, turnId: "turn-1", ok: false, stopReason: input.stopReason }) };
    }
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const local = await settleFailed({ stopReason: "reasoning_only", origin: "user", local: true });
      expect(local.steps).toEqual(["backup"]);
      expect(local.scheduled).toHaveLength(1);
      // the engine exited after the failed call: the cause is its stop token
      const exited = await settleFailed({ stopReason: "exit_before_result", origin: "user" });
      expect(exited.cause).toBe("exit_before_result");
      expect(exited.steps).toEqual(["unfinished_tool_failure"]);
      expect(exited.scheduled).toEqual([expect.objectContaining({ ok: false, failureCause: "exit_before_result", stopReason: "exit_before_result" })]);
      // read past the failed-turn row the settlement wrote after the call
      expect(exited.rows.at(-1)).toMatchObject({ turnId: "turn-1", tool: { name: "error: claude process exited before replying", ok: false } });
      // an automated turn (another bot's request) the same way
      expect((await settleFailed({ stopReason: "error", origin: "bot" })).steps).toEqual(["unfinished_tool_failure"]);
      // the runtime's own error is the cause: a usage limit or a lost network
      // stopped the turn, not the failed call
      const limited = await settleFailed({ stopReason: "error", runtimeError: "You've hit your weekly limit · resets Oct 12 at 2:30pm (America/New_York)", origin: "user" });
      expect(limited.cause).toMatch(/weekly limit/);
      expect(limited.scheduled).toEqual([expect.objectContaining({ failureCause: limited.cause })]);
      expect(limited.steps).toEqual([]);
      for (const stop of [{ stopReason: "error", runtimeError: "read ECONNRESET" }, { stopReason: "auth_required" }]) {
        const settled = await settleFailed({ ...stop, origin: "bot" });
        expect(settled.scheduled).toHaveLength(1);
        expect(settled.steps).toEqual([]);
      }
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("writes a teammate's outcome as what that turn shows elsewhere (index-leaves/botmailConfined.ts)", () => {
    let from: string | undefined;
    const outcomes: unknown[] = [];
    settle({ ok: true }, [person, { role: "bot", kind: "text", turnId: "turn-1", text: "Done." }], {
      botmailConfined: { shownFor: (source: string, write: () => unknown) => { from = source; try { return write(); } finally { from = undefined; } } },
      relayPersonAttention: () => ({ posted: false }), peerOutcomeDeps: {}, settlePeerOutcome: () => { outcomes.push(from); },
    });
    expect(outcomes).toEqual(["t-silent"]);
  });

  it("a failed turn whose engine said nothing gets one failed-turn row with the cause", () => {
    const appended = settle({ ok: false, stopReason: "exit_before_result" }, [person]);
    expect(appended).toEqual([{ threadId: "t-silent", message: expect.objectContaining({
      role: "bot", kind: "activity", turnId: "turn-1", tool: expect.objectContaining({ name: "error: claude process exited before replying", ok: false }),
    }) }]);
  });

  it.each(["handed on", "declined", "already worked", "already replied"] as const)(
    "reports a peer usage refusal only if it was not handed on (%s)", async (outcome) => {
      const incidents: unknown[] = [];
      const pending = outcome === "handed on" || outcome === "declined";
      const rows = [person, ...(outcome === "already worked"
        ? [{ role: "bot", kind: "activity", turnId: "turn-1", tool: { name: "read_file", ok: true } }]
        : outcome === "already replied"
          ? [{ role: "bot", kind: "text", turnId: "turn-1", text: "I started the work." }]
          : [])];
      const appended = settle({ ok: false, stopReason: "quota" }, rows, {
        limitFailover: {
          dispatchOf: () => ({ peer: true }),
          turnFailed: () => pending,
          peerResendOf: () => pending ? Promise.resolve(outcome === "handed on") : undefined,
        },
        reportIncident: (incident: unknown) => incidents.push(incident),
      });
      await Promise.resolve();

      if (outcome === "handed on") {
        expect(incidents).toEqual([]);
        expect(appended).toEqual([]);
      } else {
        expect(incidents).toEqual([expect.objectContaining({ kind: "failed", detail: "quota" })]);
        expect(appended).toEqual([{ threadId: "t-silent", message: expect.objectContaining({
          role: "bot", kind: "activity", turnId: "turn-1",
          tool: expect.objectContaining({ name: expect.stringMatching(/^error:/), ok: false }),
        }) }]);
      }
    },
  );

  it("an ok turn that left nothing at all says its engine answered nothing", () => {
    const appended = settle({ ok: true }, [person]);
    expect(appended).toHaveLength(1);
    expect(appended[0]!.message.tool.name).toMatch(/^error: The bot's engine ended this turn without an answer/);
  });

  it.each([
    ["without a request", undefined],
    ["with a stopped request", { messageId: "m-1", origin: { kind: "user" }, stopped: true }],
    ["with an internal request", { messageId: "m-1", origin: { kind: "internal" } }],
  ])("reports an empty turn after tools when it cannot resend %s", (_case, request) => {
    const rows = [person, { role: "bot", kind: "activity", turnId: "turn-1", tool: { name: "read_file", ok: true } }];
    const appended = settle({ ok: true }, rows, {
      shouldEmptyResponseRetry,
      emptyResponseRetry: { take: () => true, clear: () => {} },
      directRequestOwners: { get: () => request },
    });
    expect(appended).toEqual([{ threadId: "t-silent", message: expect.objectContaining({
      role: "bot", kind: "text", turnId: "turn-1", text: expect.stringMatching(/\S/),
    }) }]);
  });

  it("restores the empty-turn report if a reserved local backup cannot start", () => {
    let notStarted: (() => void) | undefined;
    const appended = settle({ ok: true }, [person], {
      directRequestOwners: { get: () => ({ localModel: true, messageId: "m-1", origin: { kind: "user" } }) },
      scheduleUnfinishedTurn: (_bot: string, _thread: string, _turn: string, outcome: { emptyAnswer?: boolean; onNotStarted?: () => void }) => {
        if (!outcome.emptyAnswer) return false;
        notStarted = outcome.onNotStarted;
        return true;
      },
    });
    expect(appended).toEqual([]);
    expect(notStarted).toBeTypeOf("function");
    notStarted?.();
    expect(appended).toHaveLength(1);
    expect(appended[0]!.message.tool.name).toMatch(/^error: The bot's engine ended this turn without an answer/);
  });

  it("leaves an empty turn quiet when it resends the original message", () => {
    const resent: unknown[][] = [];
    const rows = [person, { role: "bot", kind: "activity", turnId: "turn-1", tool: { name: "read_file", ok: true } }];
    const appended = settle({ ok: true }, rows, {
      shouldEmptyResponseRetry,
      emptyResponseRetry: { take: () => true },
      directRequestOwners: { get: () => ({ messageId: "m-1", origin: { kind: "user" } }) },
      turnSpeakers: { get: () => undefined },
      resendUserMessage: (...args: unknown[]) => { resent.push(args); },
    });
    expect(resent).toEqual([["bot-1", "t-silent", "m-1", undefined, "empty-response-retry"]]);
    expect(appended).toEqual([]);
  });

  it("a turn the server stopped with a cause gets no second row: the stop writes its own", () => {
    const turnStops = { read: () => ({ turnId: "turn-1", cause: "This turn stopped: the bot's Works on changed from This computer to Off while it ran. Send your message again." }) };
    expect(settle({ ok: false, stopReason: "exit_before_result" }, [person], { turnStops })).toEqual([]);
  });

  it("a Stop, a failure already said, and an answer add nothing", () => {
    expect(settle({ ok: false, stopReason: "interrupted" }, [person])).toEqual([]);
    expect(settle({ ok: false, stopReason: "exit_before_result" }, [person, { role: "bot", kind: "activity", tool: { ...failedTurnTool("provider refused"), ok: false } }])).toEqual([]);
    expect(settle({ ok: true }, [person, { role: "bot", kind: "text", text: "Here is the status." }])).toEqual([]);
  });
});

// #6405: the account retry takes the turn, so the later block (which
// remembers a sign-out only when nothing took it) does not run. The refusal
// is still remembered for the next message.
describe("a sign-in the account retry continues (#6405)", () => {
  const engine = "claude-6405-held";
  const account = JSON.stringify(["server", "organization", "primary"]);
  afterEach(() => clearEngineRefusal(engine, account));

  it("remembers the refused account even though another account takes the turn", () => {
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const bot = { id: "bot-1", modelSelection: { instanceId: engine, model: "opus" } };
    const overrides: Record<string, unknown> = {
      limitFailover: { turnFailed: () => true, dispatchOf: () => undefined },
      turnFailureCause: () => "not logged in",
      readinessFailureClass: () => ({ kind: "owner", cause: "signed_out" }),
      registry: { get: () => ({ instanceId: engine }) },
      turnAccessByThread: { get: () => undefined },
      refusalAccount: () => account,
      turnSlotFor: () => "primary",
      noteEngineRefusal,
      limitKindOf: () => null,
    };
    const host = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
    try {
      handleTurnCompleted({
        type: "turn.completed", threadId: "t-6405", turnId: "turn-1", ok: false,
        stopReason: "auth_required", providerInstanceId: engine,
      }, { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" }, host);
    } catch {
      // later steps of the handler are not under test
    }
    expect(activeEngineRefusal(engine, account, Date.now())?.cause).toBe("signed_out");
  });
});

// [M-20261210-005] a turn on a model of a computer listed under an engine used no account of it: its
// failure holds nothing on that account, and its reply clears nothing the account's own refusal holds
describe("a turn on a model of a computer under its engine", () => {
  const engine = "demo-engine-local-row";
  const account = JSON.stringify(["server", "organization", "primary"]);
  const onComputer = { instanceId: engine, model: "deskab12cd::demo-local-7b" };
  afterEach(() => clearEngineRefusal(engine, account));
  function run(ok: boolean, selection: { instanceId: string; model: string }): void {
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const overrides: Record<string, unknown> = {
      limitFailover: { turnFailed: () => true, dispatchOf: () => ({ selection }) },
      turnFailureCause: () => "not logged in",
      readinessFailureClass: () => ({ kind: "owner", cause: "signed_out" }),
      registry: { get: () => ({ instanceId: engine }) },
      turnAccessByThread: { get: () => undefined },
      refusalAccount: () => account,
      turnSlotFor: () => "primary",
      noteEngineRefusal,
      clearEngineRefusal,
      limitKindOf: () => null,
    };
    const host = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
    try {
      handleTurnCompleted({
        type: "turn.completed", threadId: "t-local-row", turnId: "turn-1", ok,
        ...(ok ? {} : { stopReason: "auth_required" }), providerInstanceId: engine,
      }, { bot: { id: "bot-1", modelSelection: selection }, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" }, host);
    } catch {
      // later steps of the handler are not under test
    }
  }

  it("holds nothing on the engine's account when it fails", () => {
    run(false, onComputer);
    expect(activeEngineRefusal(engine, account, Date.now())).toBeUndefined();
  });

  it("leaves the account's own refusal in place when it answers, which a cloud model's reply clears", () => {
    noteEngineRefusal({ engine, account, cause: "signed_out", at: Date.now() - 1_000 });
    run(true, onComputer);
    expect(activeEngineRefusal(engine, account, Date.now())?.cause).toBe("signed_out");
    run(true, { instanceId: engine, model: "demo-cloud" });
    expect(activeEngineRefusal(engine, account, Date.now())).toBeUndefined();
  });
});

// [D-20261211-016] a turn that failed because its engine access was refused
// says so once, for the bot really stopped and the person whose access it is
// (server/engines/lost-engine-access.ts), from the engine layer's own verdict
describe("a turn its engine refused for a lost access (D-20261211-016)", () => {
  const engine = "demo-engine-lost-access";
  const account = JSON.stringify(["subscription", "pr_ada", "primary"]);
  /** The provider's refusal as the engine layer hands it over (#4711). */
  const PLAN_REFUSAL = "API Error: 403 Your organization has disabled subscription access for this app. Use an API key instead.";
  afterEach(() => clearEngineRefusal(engine, account));

  function run(book: LostEngineAccessBook, bot: { id: string; hidden?: boolean }, event: { ok: boolean; cause?: string; taken?: boolean; routine?: boolean; failover?: ReturnType<typeof createLimitFailoverHost> }): void {
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const overrides: Record<string, unknown> = {
      limitFailover: event.failover ?? { turnFailed: () => event.taken === true, dispatchOf: () => undefined },
      turnFailureCause: () => event.cause,
      // the real classification of a failed turn (routine-recovery.ts)
      readinessFailureClass: (failure: string, facts: { stopReason?: string }) => classifyRoutineFailure(failure, facts),
      registry: { get: () => ({ instanceId: engine, driverKind: "demo-driver" }) },
      turnAccessByThread: { get: () => ({ via: "subscription", payerPrincipalId: "pr_ada" }) },
      refusalAccount: () => account,
      turnSlotFor: () => "primary",
      effectiveBotOwner: () => "pr_owner",
      noteEngineRefusal,
      clearEngineRefusal,
      limitKindOf: () => null,
      lostEngineAccess: book,
      cfg: {},
    };
    const host = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
    try {
      handleTurnCompleted({
        type: "turn.completed", threadId: `t-${bot.id}`, turnId: "turn-1", ok: event.ok,
        ...(event.ok ? {} : { stopReason: "failed" }), providerInstanceId: engine,
      }, { routineRun: event.routine ? { id: "run", routineId: "routine", status: "failed" } : undefined, bot: { ...bot, modelSelection: { instanceId: engine, model: "demo-model" } }, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" }, host);
    } catch {
      // later steps of the handler are not under test
    }
  }

  // #7375: the real host takes responsibility even when no account takes the turn.
  // A stub returning false misses both the immediate and deferred reconnect.
  it.each(["peer", "user", "takeover", "routine"])("reports only a stopped turn through failover (%s)", async (kind) => {
    const book = createLostEngineAccess();
    const note = vi.spyOn(book, "note");
    const selection = { instanceId: engine, model: "opus" };
    const request = { turnId: "turn-1", messageId: "m1", origin: { kind: kind === "peer" ? "peer" : "user" } };
    const spare = { instanceId: "spare", driverKind: "claudeAgent", models: ["opus"], via: "subscription" as const };
    const resend = vi.fn(async () => true);
    const replaceFailure = vi.fn();
    const failover = createLimitFailoverHost({
      store: new LimitFailoverStore({ file: null, now: Date.now }), now: Date.now, enabled: () => true,
      engineName: (id) => id, engine: (instanceId) => ({ instanceId, driverKind: "claudeAgent" }),
      candidates: async () => kind === "takeover" ? [spare] : [], preferred: () => [], config: () => undefined,
      payer: () => "pr_ada", threadSelection: () => selection, busy: () => false, switchThread: () => null,
      note: vi.fn(), replaceFailure, request: () => request, resend, rerunRoutine: () => false,
    });
    failover.noteDispatch("t-bot-scout", {
      botId: "bot-scout", engine: { instanceId: engine, driverKind: "claudeAgent" }, selection,
      payer: "pr_ada", at: Date.now(), ...(kind === "peer" ? { peer: true } : {}),
    });
    run(book, { id: "bot-scout" }, { ok: false, cause: kind === "user" ? "401 Unauthorized" : PLAN_REFUSAL, failover, routine: kind === "routine" });
    await failover.idle();
    expect(resend).toHaveBeenCalledTimes(kind === "takeover" ? 1 : 0);
    expect(replaceFailure).toHaveBeenCalledTimes(kind === "peer" || kind === "user" ? 1 : 0);
    expect(note).toHaveBeenCalledTimes(kind === "takeover" ? 0 : 1);
    expect(book.listFor("pr_owner", () => true)).toEqual([]);
    expect(book.listFor("pr_ada", () => true)).toEqual(kind === "takeover" ? [] : [
      expect.objectContaining({ botId: "bot-scout", engine, account, cause: kind === "user" ? "signed_out" : "plan_access" }),
    ]);
  });

  it("three refused turns of the teammate are ONE row that names it, for the person who pays; the bot that reported it has none", () => {
    const book = createLostEngineAccess();
    for (let turn = 0; turn < 3; turn += 1) run(book, { id: "bot-scout" }, { ok: false, cause: PLAN_REFUSAL });
    // the bot that asked the teammate and wrote about the 403 in its reply answered fine
    run(book, { id: "bot-atlas" }, { ok: true });
    const rows = book.listFor("pr_ada", () => true);
    expect(rows).toEqual([expect.objectContaining({ botId: "bot-scout", cause: "plan_access", engine, account, person: "pr_ada" })]);
    // isolation: the bot's owner did not pay for this turn, another person even less
    expect(book.listFor("pr_owner", () => true)).toEqual([]);
    expect(book.listFor("pr_bob", () => true)).toEqual([]);
  });

  it("a refused sign-in is its own cause; a failure that is no refused access, a turn another account took and a hidden bot say nothing", () => {
    const book = createLostEngineAccess();
    run(book, { id: "bot-scout" }, { ok: false, cause: "API Error: 401 authentication_failed" });
    expect(book.listFor("pr_ada", () => true).map((row) => row.cause)).toEqual(["signed_out"]);
    const quiet = createLostEngineAccess();
    run(quiet, { id: "bot-a" }, { ok: false, cause: "API Error: 529 overloaded" });
    run(quiet, { id: "bot-b" }, { ok: false, cause: PLAN_REFUSAL, taken: true });
    run(quiet, { id: "bot-c", hidden: true }, { ok: false, cause: PLAN_REFUSAL });
    expect(quiet.listFor("pr_ada", () => true)).toEqual([]);
  });

  it("the bot's next answer on that engine ends it", () => {
    const book = createLostEngineAccess();
    run(book, { id: "bot-scout" }, { ok: false, cause: PLAN_REFUSAL });
    expect(book.listFor("pr_ada", () => true)).toHaveLength(1);
    run(book, { id: "bot-scout" }, { ok: true });
    expect(book.listFor("pr_ada", () => true)).toEqual([]);
  });
});

it("keeps a held renewal waiting without claiming a busy turn", async () => {
  const threadId = "weaving";
  const setTaskActivity = vi.fn();
  const fallback = stubHost();
  const store = new Proxy({ taskByThread: () => ({ activity: "working" }), messagesFor: () => [], activePath: () => [], setTaskActivity },
    { get: (target, key) => Reflect.get(target, key) ?? fallback });
  const notify = vi.fn();
  const host = new Proxy({
    store, notify, scheduleTurnDigest: async () => {}, signInRefusalHeld: new Set([threadId]),
    directRequestOwners: new Map([[threadId, { origin: { kind: "user" } }]]),
  }, { get: (target, key) => Reflect.get(target, key) ?? fallback });
  const bot = { id: "finch", modelSelection: { instanceId: "ink" } };
  handleTurnCompleted({ type: "turn.completed", threadId, ok: false }, { bot, pushMessage: vi.fn(), completedTurnId: "draft" }, host);
  await new Promise((resolve) => setImmediate(resolve));
  expect(setTaskActivity).toHaveBeenCalledWith(bot.id, threadId, "waiting-on-you", { settledQuestion: true });
  expect(notify).not.toHaveBeenCalled();
});

// Product insights, lot A2: the settled turn's fields on its ledger row.
describe("handleTurnCompleted and the ledger turn fields", () => {
  function hostBooking(into: (row: Record<string, unknown>) => void, extra: Record<string, unknown> = {}) {
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const store = {
      messagesFor: () => [], markTerminalAssistantMessage: () => undefined, patchMessage: () => undefined,
      activePath: () => [], suggestTaskLink: () => undefined, taskByThread: () => undefined,
      addTaskUsage: () => undefined, patchTask: () => undefined, bot: () => undefined, appendMessage: () => undefined,
      group: () => undefined,
    };
    const overrides: Record<string, unknown> = {
      store, bookTurnUsage: into, limitKindOf,
      turnDuration: () => ({ durationMs: 1_200 }),
      turnCounters: () => ({ queueMs: 10, firstResponseMs: 180 }),
      billsEachUse: () => false, limitFailoverConfig: () => undefined,
      ...extra,
    };
    return new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
  }

  const bot = { id: "bot-1", name: "Ada", modelSelection: { instanceId: "claude-1", model: "fast" } };

  afterEach(() => {
    bindUsageTurnFieldsEnabled(() => false);
    clearTurnSendFacts();
  });

  it("books the settled turn with its product fields while the flag is on", () => {
    bindUsageTurnFieldsEnabled(() => true);
    const booked: Record<string, unknown>[] = [];
    const host = hostBooking((row) => { booked.push(row); });
    noteTurnSendFacts("t-fields", { via: "phone", text: 'hi <attached-image path="/tmp/a.png"/>', lang: "fr" });
    const ctx = { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" };
    try {
      handleTurnCompleted({ type: "turn.completed", threadId: "t-fields", turnId: "turn-1", ok: true }, ctx, host);
    } catch {
      // later steps of the handler are not under test
    }
    expect(booked[0]).toMatchObject({ via: "phone", attachments: 1, lang: "fr", ttfwMs: 180, outcome: { kind: "ok" } });
  });

  it("books a turn stopped before its first word as left before the first word", () => {
    bindUsageTurnFieldsEnabled(() => true);
    const booked: Record<string, unknown>[] = [];
    const host = hostBooking((row) => { booked.push(row); }, { turnCounters: () => ({ queueMs: 10, firstResponseMs: null }) });
    const ctx = { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-2" };
    try {
      handleTurnCompleted({ type: "turn.completed", threadId: "t-left", turnId: "turn-2", ok: false, stopReason: "interrupted" }, ctx, host);
    } catch {
      // later steps of the handler are not under test
    }
    expect(booked[0]).toMatchObject({ outcome: { kind: "stopped" }, leftBeforeFirstWord: true });
    expect(booked[0]).not.toHaveProperty("ttfwMs");
  });

  it("names a room turn's surface room", () => {
    bindUsageTurnFieldsEnabled(() => true);
    const booked: Record<string, unknown>[] = [];
    const host = hostBooking((row) => { booked.push(row); });
    const ctx = { bot: undefined, group: { id: "g" }, speaker: { botId: "bot-a", name: "A" }, pushMessage: () => {}, completedTurnId: "turn-3" };
    try {
      handleTurnCompleted({ type: "turn.completed", threadId: "t-room", turnId: "turn-3", ok: true }, ctx, host);
    } catch {
      // later steps of the handler are not under test
    }
    expect(booked[0]).toMatchObject({ via: "room", outcome: { kind: "ok" }, ttfwMs: 180 });
  });

  it("books no product field while the flag is off", () => {
    bindUsageTurnFieldsEnabled(() => false);
    const booked: Record<string, unknown>[] = [];
    const host = hostBooking((row) => { booked.push(row); });
    noteTurnSendFacts("t-off", { via: "phone", text: 'x <attached-image path="/tmp/a.png"/>', lang: "fr" });
    const ctx = { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-4" };
    try {
      handleTurnCompleted({ type: "turn.completed", threadId: "t-off", turnId: "turn-4", ok: true }, ctx, host);
    } catch {
      // later steps of the handler are not under test
    }
    for (const field of ["via", "ttfwMs", "leftBeforeFirstWord", "outcome", "attachments", "lang"]) {
      expect(booked[0]).not.toHaveProperty(field);
    }
  });
});

// #10557: the settled turn is measured and booked as the turn that ran, not as the bot's saved model
describe("handleTurnCompleted: the context window and the ledger of the turn that ran", () => {
  const saved = { instanceId: "claude", model: "claude-opus-5-6" };
  const catalogs: Record<string, any> = {
    claude: { options: [
      { id: "claude-opus-5-6", contextWindow: 1_000_000, contextWindows: [200_000, 1_000_000] },
      { id: "claude-haiku-5-5", contextWindow: 1_000_000, contextWindows: [200_000, 1_000_000] },
    ] },
    other: { options: [{ id: "sight-model", contextWindow: 64_000 }] },
  };

  function settle(extra: Record<string, unknown> = {}, model = saved, event: Record<string, unknown> = {}) {
    const usage: any[] = [];
    const ledger: any[] = [];
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const bot = { id: "bot-1", name: "Ada", modelSelection: model };
    const store = {
      messagesFor: () => [], activePath: () => [], markTerminalAssistantMessage: () => undefined,
      patchMessage: () => undefined, suggestTaskLink: () => undefined, patchTask: () => undefined,
      taskByThread: () => ({ modelSelection: model }), bot: () => bot, botByThread: () => bot,
      addTaskUsage: (_bot: string, _thread: string, row: unknown) => { usage.push(row); },
      appendMessage: () => undefined,
    };
    const overrides: Record<string, unknown> = {
      store,
      cfg: {},
      bookTurnUsage: (row: unknown) => { ledger.push(row); },
      registry: { get: (id: string) => ({ instanceId: id, driverKind: `${id}-driver`, models: catalogs[id] }) },
      modelContextWindow: () => 200_000,
      turnContextWindow: () => undefined,
      ...extra,
    };
    const host = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
    try {
      handleTurnCompleted({ type: "turn.completed", threadId: "t-ran", turnId: "turn-1", ok: true, usage: { input: 10, output: 5 }, ...event },
        { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" }, host);
    } catch {
      // later steps of the handler are not under test
    }
    return { window: usage[0]?.context.window, row: ledger[0] };
  }

  it("uses the engine catalogue's window when the engine reports none", () => {
    expect(settle().window).toBe(1_000_000);
    expect(settle({}, { instanceId: "claude", model: "claude-haiku-5-5" }).window).toBe(1_000_000);
  });

  it("keeps the context size the bot chose", () => {
    expect(settle({ turnContextWindow: () => 200_000 }).window).toBe(200_000);
  });

  it("books a photo or Auto turn under the model that ran it", () => {
    const limitFailover = new Proxy({}, { get: (_t, prop) => (prop === "dispatchOf" ? () => ({ selection: { instanceId: "other", model: "sight-model" } }) : () => undefined) });
    const { window, row } = settle({ limitFailover }, saved, { providerInstanceId: "other" });
    expect(row).toMatchObject({ instanceId: "other", driverKind: "other-driver", model: "sight-model" });
    expect(window).toBe(64_000);
  });

  // #10557: limitFailover.turnSucceeded clears the dispatch before this handler
  // reads it, so a successful direct turn has none left: the selection its own
  // turn started on (here the conversation's model, run by the photo model) is
  // what the row and the context size must name.
  it("books the turn that ran when no dispatch is left", () => {
    const { window, row } = settle({
      limitFailover: { dispatchOf: () => undefined },
      directTurnBots: new Map([["t-ran", { modelSelection: { instanceId: "other", model: "sight-model" } }]]),
    }, { instanceId: "openaiCompat", model: "words-model" }, { providerInstanceId: "other" });
    expect(row).toMatchObject({ instanceId: "other", driverKind: "other-driver", model: "sight-model" });
    expect(window).toBe(64_000);
  });

  it("ignores a dispatch of another engine than the one that answered", () => {
    const limitFailover = new Proxy({}, { get: (_t, prop) => (prop === "dispatchOf" ? () => ({ selection: { instanceId: "other", model: "sight-model" } }) : () => undefined) });
    expect(settle({ limitFailover }, saved, { providerInstanceId: "claude" }).row).toMatchObject({ instanceId: "claude", model: "claude-opus-5-6" });
  });

  it("books a room member's turn under the model that ran it", () => {
    const ledger: any[] = [];
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const overrides: Record<string, unknown> = {
      store: {
        messagesFor: () => [], activePath: () => [], markTerminalAssistantMessage: () => undefined, patchMessage: () => undefined,
        suggestTaskLink: () => undefined, appendMessage: () => undefined, patchGroup: () => undefined, setActivity: () => undefined,
        taskByThread: () => undefined, botByThread: () => undefined,
        bot: () => ({ id: "bot-1", modelSelection: saved }), group: () => undefined,
      },
      bookTurnUsage: (row: unknown) => { ledger.push(row); },
      registry: { get: (id: string) => ({ instanceId: id, driverKind: `${id}-driver`, models: catalogs[id] }) },
    };
    const host = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
    const speaker = { botId: "bot-1", name: "Ada", selection: { instanceId: "other", model: "sight-model" } };
    try {
      handleTurnCompleted({ type: "turn.completed", threadId: "t-room", turnId: "turn-1", ok: true },
        { bot: undefined, group: { id: "g" }, speaker, pushMessage: () => {}, completedTurnId: "turn-1" }, host);
    } catch {
      // later steps of the handler are not under test
    }
    expect(ledger[0]).toMatchObject({ instanceId: "other", model: "sight-model" });
  });
});
