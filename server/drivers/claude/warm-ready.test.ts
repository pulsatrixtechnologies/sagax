import { describe, expect, it, vi } from "vitest";

import { askClaudeBooted, CLAUDE_PREWARM_READY_MS, waitClaudePrewarmed } from "./warm-ready.ts";

describe("waitClaudePrewarmed", () => {
  it("returns at once when init already arrived", async () => {
    await expect(waitClaudePrewarmed({ sawInit: true, closing: false } as never)).resolves.toBeUndefined();
  });

  it("returns at once when the warm was aborted", async () => {
    await expect(waitClaudePrewarmed({ sawInit: false, closing: false } as never, AbortSignal.abort())).resolves.toBeUndefined();
  });

  it("resolves when init arrives", async () => {
    vi.useFakeTimers();
    const live = { sawInit: false, closing: false };
    const waiting = waitClaudePrewarmed(live as never, undefined, 5_000);
    await vi.advanceTimersByTimeAsync(30);
    live.sawInit = true;
    await vi.advanceTimersByTimeAsync(30);
    await expect(waiting).resolves.toBeUndefined();
    vi.useRealTimers();
  });

  // M-20261207-025: the real CLI prints init only once it has a prompt, so
  // a warm that waited for init alone always ran to its cap.
  it("resolves when the process answered its boot request, with no init", async () => {
    vi.useFakeTimers();
    const live = { sawInit: false, closing: false } as { sawInit: boolean; closing: boolean; booted?: boolean };
    let answer!: (ok: boolean) => void;
    const asked: Array<{ request: Record<string, unknown>; timeoutMs?: number }> = [];
    askClaudeBooted(live as never, "t-1", (_session, _thread, request, timeoutMs) => {
      asked.push({ request, timeoutMs });
      return new Promise<boolean>((resolve) => { answer = resolve; });
    });
    expect(asked).toEqual([{ request: { subtype: "mcp_status" }, timeoutMs: CLAUDE_PREWARM_READY_MS }]);
    let done = false;
    const waiting = waitClaudePrewarmed(live as never).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(done).toBe(false);
    answer(true);
    await vi.advanceTimersByTimeAsync(30);
    await waiting;
    expect(live.booted).toBe(true);
    expect(live.sawInit).toBe(false);
    vi.useRealTimers();
  });

  it("does not take a refused or unanswered boot request as up", async () => {
    const live = { sawInit: false, closing: false } as { sawInit: boolean; closing: boolean; booted?: boolean };
    askClaudeBooted(live as never, "t-1", async () => false);
    await Promise.resolve();
    await Promise.resolve();
    expect(live.booted).toBeUndefined();
  });

  it("resolves on timeout when init never comes", async () => {
    vi.useFakeTimers();
    const waiting = waitClaudePrewarmed({ sawInit: false, closing: false } as never, undefined, 100);
    await vi.advanceTimersByTimeAsync(150);
    await expect(waiting).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});
