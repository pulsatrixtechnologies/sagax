// Wait until a Claude warmOnly process is up, so the first real turn does
// not still pay the cold start (#1971).
//
// The real CLI prints its `init` frame only once it has a prompt: 2.1.332,
// started like a turn's process with no prompt, printed nothing in 10 s. It
// does answer a control request as soon as it is up (about 0.2 s after
// launch, before its MCP servers have connected), with no model call. A
// warm waited for `init` until CLAUDE_PREWARM_READY_MS, so every warm ran to
// that cap, and a call's first spoken turn waited for it (M-20261207-025).
// A warm now asks `mcp_status` (read-only: the servers' names and states)
// and takes its answer as ready.
import type { ClaudeSession } from "./session-types.ts";

/** Cap for waiting on the boot answer or init during warmOnly. A CLI that
 * never speaks still returns so the composer is not stuck; the process is at
 * least spawned. */
export const CLAUDE_PREWARM_READY_MS = 120_000;

type ControlRequest = (s: ClaudeSession, threadId: string, request: Record<string, unknown>, timeoutMs?: number) => Promise<boolean>;

/** Ask a warm's new process whether it is up. Written before the thread's
 * launch is released, so it reaches stdin before any turn's prompt. */
export function askClaudeBooted(session: ClaudeSession, threadId: string, controlRequest: ControlRequest): void {
  void controlRequest(session, threadId, { subtype: "mcp_status" }, CLAUDE_PREWARM_READY_MS).then((answered) => {
    if (answered) session.booted = true;
  });
}

/** Resolves once the warm process answered its boot request or saw init,
 * closed, aborted, or timed out. */
export function waitClaudePrewarmed(
  session: ClaudeSession,
  signal?: AbortSignal,
  timeoutMs = CLAUDE_PREWARM_READY_MS,
): Promise<void> {
  const ready = () => session.booted === true || session.sawInit || session.closing;
  if (ready() || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      clearTimeout(timeout);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const poll = setInterval(() => {
      if (ready()) done();
    }, 25);
    poll.unref?.();
    const timeout = setTimeout(done, Math.max(0, timeoutMs));
    timeout.unref?.();
    signal?.addEventListener("abort", done, { once: true });
  });
}
