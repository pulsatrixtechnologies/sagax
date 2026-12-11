import { afterEach, describe, expect, it } from "vitest";
import { openSafetyHold, resetSafetyReviewForTests, safetyHoldOpen } from "../safety/safety-review.ts";
import { activeEngineRefusal, clearEngineRefusal, noteEngineRefusal } from "../engines/engine-refusals.ts";
import { limitKindOf } from "../usage/limit-reset-time.ts";
import { createLimitTakeovers } from "../usage/limit-takeovers.ts";
import { handleTurnCompleted } from "./turn-completed.ts";
import { failedTurnTool } from "../../shared/failed-turn.ts";
import { shouldEmptyResponseRetry } from "../empty-response-retry.ts";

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
