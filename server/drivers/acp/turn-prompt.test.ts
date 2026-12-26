import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../../config.ts";
import { promptSplitFingerprints } from "../prompt-split.ts";
import { acpRpcError } from "./helpers.ts";
import { createStreamHandlers } from "./session-stream.ts";
import type { AcpTurnCtx } from "./turn-context.ts";
import { promptAcpTurn } from "./turn-prompt.ts";

function fixture() {
  const turn = { text: "Sample message" };
  const state = { text: "", stopped: false, settled: false, promptActivity: false };
  const current = { state, acknowledge: vi.fn(), asks: new Map(), runningTools: new Map(), endedToolIds: new Set() };
  const session = { sessionId: "sample", current, child: { exitCode: null }, closing: false };
  const failure = acpRpcError({ message: "Internal error", data: "HTTP 404 NOT_FOUND" }, "session/prompt");
  const request = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue({ stopReason: "end_turn" });
  const settle = vi.fn();
  const ctx = {
    DRIVER_KIND: "antigravityAgent", support: {}, turn, promptTurn: turn, cliTurn: turn,
    threadId: "sample-thread", turnId: "sample-turn", latency: {}, state, current,
    session, sessionId: session.sessionId, request, settle, acknowledge: vi.fn(),
    startQuietWatch: () => ({ lastState: () => null }), setAccountModels: vi.fn(),
  } as unknown as AcpTurnCtx;
  return { ctx, request, settle, failure };
}

describe("Antigravity ACP prompt recovery", () => {
  it("resends the same silent prompt once and settles once", async () => {
    const { ctx, request, settle } = fixture();
    await promptAcpTurn(ctx);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[0]).toBe("session/prompt");
    expect(request.mock.calls[1]?.[1]).toEqual(request.mock.calls[0]?.[1]);
    expect(settle).toHaveBeenCalledExactlyOnceWith(ctx.threadId, ctx.session, true, null);
  });

  it("propagates a persistent failure after two sends", async () => {
    const { ctx, request, failure } = fixture();
    request.mockRejectedValue(failure);
    await expect(promptAcpTurn(ctx)).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each(["activity", "permission", "tool", "replacement", "stop", "settled", "closing"])("does not resend after %s", async (event) => {
    const { ctx, request, failure } = fixture();
    request.mockReset().mockImplementationOnce(async () => {
      if (event === "activity") {
        const stream = createStreamHandlers({
          support: ctx.support, threadId: ctx.threadId, getSession: () => ctx.session,
          emit: vi.fn(), base: () => ({}), ACP_COMPACTION_COLLAPSE_RATIO: 0.5,
        });
        stream.handleNotification({ method: "session/update", params: {
          sessionId: ctx.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { text: "Started" } },
        } });
      }
      if (event === "permission") ctx.state.startupActivity = true;
      if (event === "tool") ctx.current.endedToolIds.add("sample");
      if (event === "replacement") ctx.session.current = { ...ctx.current };
      if (event === "stop") ctx.state.stopped = true;
      if (event === "settled") ctx.state.settled = true;
      if (event === "closing") ctx.session.closing = true;
      throw failure;
    });
    await expect(promptAcpTurn(ctx)).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("does not retry another driver", async () => {
    const { ctx, request, failure } = fixture();
    ctx.DRIVER_KIND = "sample";
    await expect(promptAcpTurn(ctx)).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("leaves other errors alone", async () => {
    const { ctx, request } = fixture();
    const error = new Error("HTTP 404");
    request.mockReset().mockRejectedValue(error);
    await expect(promptAcpTurn(ctx)).rejects.toBe(error);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("settles a completed answer when the split receipt cannot be written", async () => {
    const { ctx, settle } = fixture();
    const receiptDir = join(DATA_DIR, "prompt-split");
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(receiptDir, "an ordinary file stands where the receipt folder belongs");
    ctx.pendingSplitReceipt = { key: "sample-receipt", receipt: promptSplitFingerprints("stable", "volatile"), previous: null };
    try {
      await promptAcpTurn(ctx);
    } finally {
      rmSync(receiptDir, { force: true });
    }
    // session/prompt already resolved: a receipt I/O failure is logged, never a lost answer.
    expect(settle).toHaveBeenCalledWith(ctx.threadId, ctx.session, true, null);
  });
});
