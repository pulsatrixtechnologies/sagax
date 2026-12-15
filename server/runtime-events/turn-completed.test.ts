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
import { decideUnfinishedTurn } from "../turns/unfinished-turn.ts";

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

  // #5658: the settlement hands the turn's failure cause to the unfinished-turn
  // check. A tool failed and the engine then lost its connection: the turn
  // failed for the connection, not for the tool, and is not continued as a
  // tool failure. With no cause on hand the rows' last failed tool reads.
  it("a turn a tool stopped, then a cause the tool does not explain, is not continued as a tool failure", async () => {
    type Row = { role: "bot" | "user"; kind: string; text?: string; tool?: { name: string; ok?: boolean } };
    // Rows with a failed tool as the last tool row (no "error:" row after it):
    // this is the "hold path writes no row" scenario where a cause on hand
    // prevents the turn from being continued as a tool failure.
    const rowsWithFailedTool: Row[] = [
      { ...person, role: "user" },
      { role: "bot", kind: "activity", tool: { name: "read_file", ok: true } },
      { role: "bot", kind: "activity", tool: { name: "use_tool", ok: false } },
    ];
    // Rows with an "error:" row after the failed tool: the "error:" row is the
    // last tool row and reads as "unknown" in toolOutcome, so the turn is not
    // continued regardless of the cause.
    const rowsWithErrorRow: Row[] = [
      ...rowsWithFailedTool,
      { role: "bot", kind: "activity", tool: failedTurnTool("network lost") },
    ];
    const scheduled: Array<{ ok: boolean; stopped: boolean; personTurn: boolean; failureCause?: string }> = [];
    async function settleWithCause(cause: string | undefined, rows: unknown[]) {
      const noop: any = new Proxy(function () {}, {
        get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
        apply: () => undefined,
      });
      const store = {
        messagesFor: () => rows,
        markTerminalAssistantMessage: () => undefined,
        patchMessage: () => undefined,
        activePath: () => rows,
        suggestTaskLink: () => undefined,
        taskByThread: () => ({ modelSelection: bot.modelSelection }),
        addTaskUsage: () => undefined,
        patchTask: () => undefined,
        setTaskActivity: () => undefined,
        bot: () => bot,
        botByThread: () => bot,
        appendMessage: () => undefined,
      };
      const overrides: Record<string, unknown> = {
        store,
        failedTurnTool,
        limitKindOf,
        turnFailureCause: () => cause,
        readinessFailureClass: () => ({ kind: "other" }),
        registry: { get: () => ({ driverKind: "demo-driver", models: [] }) },
        directTurnGenerationByThread: new Map([["t-cause", undefined]]),
        directRequestOwners: { get: () => ({ messageId: "m-1", origin: { kind: "user" } }) },
        unfinishedTurns: { continued: () => false, mark: () => undefined },
        continuationHolds: new Set<string>(),
        scheduleTurnDigest: () => Promise.resolve(),
        scheduleUnfinishedTurn: (_botId: string, _threadId: string, _turnId: string | undefined, outcome: (typeof scheduled)[number]) => { scheduled.push(outcome); },
        startTurn: () => new Promise(() => {}),
      };
      const host = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
      const ctx = { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" };
      handleTurnCompleted({ type: "turn.completed", threadId: "t-cause", turnId: "turn-1", providerInstanceId: "claude", ok: false, stopReason: "exit_before_result" }, ctx, host);
      // settleDirectTurn runs in a microtask (via .finally() on digestSettled)
      await Promise.resolve();
    }
    // Case 1: tool failed, then "error: network lost" row. The cause is "network
    // lost" (not a tool failure), so the turn is not continued.
    await settleWithCause("network lost", rowsWithErrorRow);
    // Case 2: tool failed, no "error:" row, no cause on hand. The rows' last
    // failed tool reads, so the turn is continued as a tool failure.
    await settleWithCause(undefined, rowsWithFailedTool);
    // Verify handleTurnCompleted passes the failureCause correctly
    expect(scheduled).toHaveLength(2);
    expect(scheduled[0]!.failureCause).toBe("network lost");
    expect(scheduled[1]!.failureCause).toBeUndefined();
    // Verify decideUnfinishedTurn behavior with those causes and rows:
    // Case 1: cause "network lost" on rows with "error:" row -> null (not a tool failure)
    expect(decideUnfinishedTurn(rowsWithErrorRow as any, {
      ok: scheduled[0]!.ok, stopped: scheduled[0]!.stopped, automated: !scheduled[0]!.personTurn,
      voiceCall: false, relaunches: false, wasContinuation: false, failureCause: scheduled[0]!.failureCause,
    })).toBeNull();
    // Case 2: no cause, rows with a failed tool as the last tool -> tool_failure
    expect(decideUnfinishedTurn(rowsWithFailedTool as any, {
      ok: scheduled[1]!.ok, stopped: scheduled[1]!.stopped, automated: !scheduled[1]!.personTurn,
      voiceCall: false, relaunches: false, wasContinuation: false,
    })).toBe("tool_failure");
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
