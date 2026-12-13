import { createHash } from "node:crypto";

/** One tracker per prompt. Content chunks are deltas, tool updates are
 * snapshots. Keep only their fingerprints, never an output history. */
export function promptProgress() {
  const tools = new Map<string, string>();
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
    if (update.status === "completed" || update.status === "failed") {
      if (tools.get(id) === "done") return false;
      tools.set(id, "done");
      return true;
    }
    const output = update.rawOutput ?? update.content;
    if (output == null || output === "" || (Array.isArray(output) && !output.length)) {
      if (kind !== "tool_call" || tools.has(id)) return false;
      tools.set(id, "started");
      return true;
    }
    const digest = createHash("sha256").update(JSON.stringify(output)).digest("hex");
    if (tools.get(id) === digest) return false;
    tools.set(id, digest);
    return true;
  };
}
