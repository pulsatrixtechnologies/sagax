import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CLAUDE_NO_RESPONSE,
  COMPACT_CONTINUE_PROMPT,
  compactContinueStoppedMessage,
} from "./compact-continue.ts";
import { handleClaudeContent } from "./stream-content.ts";
import { handleClaudeResult } from "./stream-result.ts";
import { STEERED_CONTINUATION_GRACE_MS } from "./session-types.ts";

afterEach(() => {
  vi.useRealTimers();
});

/** Minimal turn ctx that drives content + result the way a fake CLI stream does. */
function makeCtx(opts?: { writeOk?: boolean }) {
  const events: any[] = [];
  const written: any[] = [];
  const turn: any = {
    turnId: "turn-1",
    input: { guestConfined: false },
    settled: false,
    sawStreamDelta: false,
    pendingSteers: new Set<string>(),
    deferred: null,
    continuationGrace: null,
    continuationSilence: null,
    steps: [],
  };
  const session: any = {
    turn,
    toolNames: new Map(),
    volatile: "",
    volatileSections: undefined,
    replaysUserMessages: true,
    closing: false,
  };
  const settleResult = vi.fn((result: any) => {
    turn.settled = true;
    session.turn = null;
    events.push({ type: "settle", result });
  });
  const writeUser = vi.fn(async (_s: unknown, _threadId: string, msg: unknown) => {
    written.push(msg);
    return opts?.writeOk !== false;
  });
  const ctx: any = {
    session,
    threadId: "t1",
    sessionId: "sess-1",
    emit: (event: unknown) => events.push(event),
    base: (threadId: string, turnId: string) => ({
      eventId: "e",
      provider: "claude",
      threadId,
      turnId,
      createdAt: "now",
    }),
    currentTurnId: () => turn.turnId,
    settleResult,
    // as the driver's own (wire.ts): the limit explains the turn
    reachLimit: vi.fn(() => { turn.limitReached = turn.explained = true; }),
    noteCostState: vi.fn(),
    noteModelUsage: vi.fn(() => undefined),
    closeSession: vi.fn(),
    writeUser,
    stopSession: vi.fn(),
    cwd: "/tmp",
    liveCommands: new Map(),
    liveCommandsKey: () => "k",
    retry: {},
    retryState: new Map(),
    support: {
      GUEST_FORBIDDEN_TOOLS: new Set(),
      withWhy: (m: string) => m,
      rebuiltSessionNotice: () => "rebuilt",
      contextRenewedNotice: () => "renewed",
      extractMcpImages: () => [],
    },
  };
  return { ctx, events, written, turn, session, settleResult, writeUser, closeSession: ctx.closeSession };
}

function feed(ctx: any, frames: Record<string, unknown>[]) {
  for (const frame of frames) {
    if (frame.type === "result") handleClaudeResult(ctx, frame);
    else handleClaudeContent(ctx, frame);
  }
}

describe("post-compaction No response requested (#5910)", () => {
  it("steers one continuation after compact then No response requested, then keeps a real answer", async () => {
    const { ctx, events, written, turn, settleResult, writeUser } = makeCtx();

    feed(ctx, [
      { type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "auto" } },
      { type: "assistant", message: { content: [{ type: "text", text: CLAUDE_NO_RESPONSE }] } },
      { type: "result", is_error: false, stop_reason: "end_turn", total_cost_usd: 0.01 },
    ]);

    expect(turn.sawCompaction).toBe(true);
    expect(turn.answeredAfterCompact).toBeFalsy();
    expect(JSON.stringify(events)).not.toContain(CLAUDE_NO_RESPONSE);
    expect(settleResult).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(writeUser).toHaveBeenCalled());
    expect(written[0].message.content).toBe(COMPACT_CONTINUE_PROMPT);
    expect(turn.compactContinuations).toBe(1);
    expect(turn.settled).toBe(false);

    // Continuation announces itself, then answers for real.
    feed(ctx, [
      { type: "system", subtype: "init", session_id: "sess-1", model: "claude", tools: [], permissionMode: "default" },
      { type: "assistant", message: { content: [{ type: "text", text: "Settings listed; here is the summary." }] } },
      { type: "result", is_error: false, stop_reason: "end_turn", total_cost_usd: 0.02 },
    ]);

    expect(turn.answeredAfterCompact || events.some((e) => e.type === "settle")).toBe(true);
    expect(settleResult).toHaveBeenCalled();
    const settled = events.find((e) => e.type === "settle");
    expect(settled.result.ok).toBe(true);
    expect(JSON.stringify(events.filter((e) => e.type === "item.completed"))).toContain("Settings listed");
    expect(JSON.stringify(events)).not.toContain(CLAUDE_NO_RESPONSE);
  });

  it("after two empty post-compaction settles, shows the plain stopped line with Retry", async () => {
    const { ctx, events, turn, settleResult, writeUser } = makeCtx();

    feed(ctx, [
      { type: "system", subtype: "compact_boundary" },
      { type: "assistant", message: { content: [{ type: "text", text: CLAUDE_NO_RESPONSE }] } },
      { type: "result", is_error: false, stop_reason: "end_turn", total_cost_usd: 0.01 },
    ]);
    await vi.waitFor(() => expect(writeUser).toHaveBeenCalledTimes(1));
    expect(turn.compactContinuations).toBe(1);

    // Continuation 1 also empty.
    feed(ctx, [
      { type: "system", subtype: "init", session_id: "sess-1", model: "claude", tools: [], permissionMode: "default" },
      { type: "assistant", message: { content: [{ type: "text", text: CLAUDE_NO_RESPONSE }] } },
      { type: "result", is_error: false, stop_reason: "end_turn", total_cost_usd: 0.02 },
    ]);
    await vi.waitFor(() => expect(writeUser).toHaveBeenCalledTimes(2));
    expect(turn.compactContinuations).toBe(2);
    expect(settleResult).not.toHaveBeenCalled();

    // Continuation 2 also empty → stop with the plain line.
    feed(ctx, [
      { type: "system", subtype: "init", session_id: "sess-1", model: "claude", tools: [], permissionMode: "default" },
      { type: "assistant", message: { content: [{ type: "text", text: "" }] } },
      { type: "result", is_error: false, stop_reason: "end_turn", total_cost_usd: 0.03 },
    ]);

    expect(settleResult).toHaveBeenCalled();
    const settled = events.find((e) => e.type === "settle");
    expect(settled.result.ok).toBe(false);
    expect(settled.result.stopReason).toBe("compact_no_response");
    const err = events.find((e) => e.type === "runtime.error");
    expect(err.message).toBe(compactContinueStoppedMessage("Claude"));
    expect(JSON.stringify(events)).not.toContain(CLAUDE_NO_RESPONSE);
  });

  it("leaves a normal turn without compaction untouched", () => {
    const { ctx, events, settleResult, writeUser } = makeCtx();

    feed(ctx, [
      { type: "assistant", message: { content: [{ type: "text", text: "Hello there." }] } },
      { type: "result", is_error: false, stop_reason: "end_turn", total_cost_usd: 0.01 },
    ]);

    expect(writeUser).not.toHaveBeenCalled();
    expect(settleResult).toHaveBeenCalledTimes(1);
    expect(events.find((e) => e.type === "settle").result.ok).toBe(true);
    expect(events.some((e) => e.type === "item.completed" && e.text === "Hello there.")).toBe(true);
  });

  it("never streams the CLI sentence as deltas after compact_boundary", () => {
    const { ctx, events } = makeCtx();

    feed(ctx, [
      { type: "system", subtype: "compact_boundary" },
      {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "No response" } },
      },
      {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: " requested." } },
      },
      { type: "assistant", message: { content: [{ type: "text", text: CLAUDE_NO_RESPONSE }] } },
    ]);

    expect(events.filter((e) => e.type === "content.delta")).toEqual([]);
    expect(events.filter((e) => e.type === "item.completed")).toEqual([]);
  });

  const BOUNDARY = { type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "auto" } };
  const SENTENCE = { type: "assistant", message: { content: [{ type: "text", text: CLAUDE_NO_RESPONSE }] } };
  const OK_RESULT = { type: "result", is_error: false, stop_reason: "end_turn", total_cost_usd: 0.01 };
  const LIMIT_RESULT = { type: "result", is_error: true, api_error: "usage_limit_reached", result: "limit reached", total_cost_usd: 0.01 };

  it("a usage-limit result after a compaction keeps its quota stop and writes no continuation", async () => {
    const { ctx, events, session, settleResult, writeUser } = makeCtx();
    session.sawInit = true;

    feed(ctx, [BOUNDARY, SENTENCE, LIMIT_RESULT]);
    await Promise.resolve();

    expect(writeUser).not.toHaveBeenCalled();
    expect(settleResult).toHaveBeenCalledTimes(1);
    const settled = events.find((e) => e.type === "settle");
    expect(settled.result.ok).toBe(false);
    expect(settled.result.stopReason).toBe("quota");
    expect(JSON.stringify(events)).not.toContain(compactContinueStoppedMessage("Claude"));
  });

  it("a usage-limit result once both continuations are used still settles as quota", async () => {
    const { ctx, events, turn, session, settleResult, writeUser } = makeCtx();
    session.sawInit = true;
    feed(ctx, [BOUNDARY, SENTENCE]);
    turn.compactContinuations = 2;

    feed(ctx, [LIMIT_RESULT]);

    expect(writeUser).not.toHaveBeenCalled();
    expect(settleResult).toHaveBeenCalledTimes(1);
    expect(events.find((e) => e.type === "settle").result.stopReason).toBe("quota");
    expect(JSON.stringify(events)).not.toContain(compactContinueStoppedMessage("Claude"));
  });

  it("a lost sign-in after a compaction keeps auth_required and writes no continuation", () => {
    const { ctx, events, turn, session, settleResult, writeUser } = makeCtx();
    session.sawInit = true;
    feed(ctx, [BOUNDARY]);
    turn.authFailed = turn.explained = true;

    feed(ctx, [{ type: "result", is_error: true, result: "sign in again", total_cost_usd: 0 }]);

    expect(writeUser).not.toHaveBeenCalled();
    expect(settleResult).toHaveBeenCalledTimes(1);
    expect(events.find((e) => e.type === "settle").result.stopReason).toBe("auth_required");
    expect(JSON.stringify(events)).not.toContain(compactContinueStoppedMessage("Claude"));
  });

  it.each([
    ["the trigger is manual", { trigger: "manual" }, undefined],
    ["the turn is a command of the person", { trigger: "auto" }, { name: "compact" }],
  ])("a compaction the person asked for ends as it is when %s", async (_label, compact_metadata, harnessCommand) => {
    const { ctx, events, turn, settleResult, writeUser } = makeCtx();
    turn.input.harnessCommand = harnessCommand;

    feed(ctx, [{ type: "system", subtype: "compact_boundary", compact_metadata }, OK_RESULT]);
    await Promise.resolve();

    expect(turn.sawCompaction).toBeFalsy();
    expect(writeUser).not.toHaveBeenCalled();
    expect(settleResult).toHaveBeenCalledTimes(1);
    expect(events.find((e) => e.type === "settle").result.ok).toBe(true);
    expect(events.some((e) => e.type === "runtime.error")).toBe(false);
  });

  it("narration and a tool call, then the sentence, is still a turn that did not answer", async () => {
    const { ctx, events, written, turn, settleResult, writeUser } = makeCtx();

    feed(ctx, [
      BOUNDARY,
      { type: "assistant", message: { content: [{ type: "text", text: "Reading the settings first." }] } },
      { type: "assistant", message: { content: [{ type: "tool_use", id: "tu-1", name: "Read", input: { file_path: "demo.txt" } }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu-1", content: "demo" }] } },
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "No response" } } },
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: " requested." } } },
      SENTENCE,
      OK_RESULT,
    ]);

    expect(turn.answeredAfterCompact).toBe(false);
    expect(settleResult).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(writeUser).toHaveBeenCalledTimes(1));
    expect(written[0].message.content).toBe(COMPACT_CONTINUE_PROMPT);
    expect(JSON.stringify(events)).toContain("Reading the settings first.");
    expect(JSON.stringify(events)).not.toContain("No response");
  });

  it("streams live again after the first real reply that follows the compaction", () => {
    const { ctx, events, turn } = makeCtx();
    const delta = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });

    feed(ctx, [
      BOUNDARY,
      { type: "assistant", message: { content: [{ type: "text", text: "Reading the settings first." }] } },
      { type: "assistant", message: { content: [{ type: "tool_use", id: "tu-1", name: "Read", input: { file_path: "demo.txt" } }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu-1", content: "demo" }] } },
      delta("No"),
      delta("w the summary"),
      delta(": done."),
    ]);

    expect(turn.holdTextDeltas).toBe(false);
    const live = events.filter((e) => e.type === "content.delta").map((e) => e.delta);
    expect(live).toEqual(["Reading the settings first.", "Now the summary", ": done."]);
  });

  it("closes the session when the continuation has not started by the end of the grace", async () => {
    vi.useFakeTimers();
    const { ctx, events, settleResult, writeUser, closeSession } = makeCtx();

    feed(ctx, [BOUNDARY, SENTENCE, OK_RESULT]);
    expect(writeUser).toHaveBeenCalledTimes(1);
    expect(closeSession).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(STEERED_CONTINUATION_GRACE_MS + 1);

    expect(settleResult).toHaveBeenCalledTimes(1);
    expect(events.find((e) => e.type === "settle").result.stopReason).toBe("compact_no_response");
    expect(closeSession).toHaveBeenCalledWith("t1", "post-compaction continuation unanswered");
  });
});
