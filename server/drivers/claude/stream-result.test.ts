import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CLAUDE_NO_RESPONSE,
  COMPACT_CONTINUE_PROMPT,
  compactContinueStoppedMessage,
} from "./compact-continue.ts";
import { handleClaudeContent } from "./stream-content.ts";
import { handleClaudeResult } from "./stream-result.ts";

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
    reachLimit: vi.fn(),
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
  return { ctx, events, written, turn, session, settleResult, writeUser };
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
});
