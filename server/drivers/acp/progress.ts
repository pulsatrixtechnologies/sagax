import { createHash } from "node:crypto";

/** One tracker per prompt. Content chunks are deltas, tool updates are
 * snapshots. Keep only their fingerprints, never an output history. */
export function promptProgress() {
  const tools = new Map<string, { status?: string; title?: string; digest?: string }>();
  return (message: { method?: string; params?: { update?: Record<string, unknown> } }): boolean => {
    const update = message.params?.update;
    if (message.method !== "session/update" || !update) return false;
    const kind = update.sessionUpdate;
    if (kind === "agent_message_chunk" || kind === "agent_thought_chunk") {
      const chunk = update.content as { text?: unknown } | undefined;
      return typeof chunk?.text === "string" && chunk.text.length > 0;
    }
    if (kind !== "tool_call" && kind !== "tool_call_update") return false;
    const id = String(update.toolCallId ?? "");
    const previous = tools.get(id);
    if (previous?.status === "completed" || previous?.status === "failed") return false;
    // Updates are partial. A phase-only frame must not erase the last output
    // fingerprint, or alternating heartbeats can extend a stalled turn.
    const next = { ...previous };
    if (typeof update.status === "string" && update.status) next.status = update.status;
    if (typeof update.title === "string" && update.title) next.title = update.title;
    const output = update.rawOutput ?? update.content;
    if (output != null && output !== "" && !(Array.isArray(output) && !output.length)) {
      next.digest = createHash("sha256").update(JSON.stringify(output)).digest("hex");
    }
    if (next.status === previous?.status && next.title === previous?.title && next.digest === previous?.digest
        && (kind !== "tool_call" || previous)) return false;
    tools.set(id, next);
    return true;
  };
}
