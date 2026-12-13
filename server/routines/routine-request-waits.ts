import type { RuntimeEvent } from "../contracts.ts";
import { redactSecretsInText } from "../redact.ts";

/** What a run waiting on its person says, in the conversation and the run
 * (2026-11-02: it showed the bare tool id "agents__send_to_bot"). */
export function routineWaitingLine(
  event: { requestType?: string; input?: string; mcpTool?: string },
  action: string | undefined,
  botName?: (botId: string) => string | undefined,
): string {
  if (event.requestType === "question") return action ? `Waiting for your answer: ${action}` : "Waiting for your answer";
  let target: string | undefined;
  try {
    const args = event.input ? JSON.parse(event.input) as Record<string, unknown> : undefined;
    const id = typeof args?.bot_id === "string" ? args.bot_id : typeof args?.botId === "string" ? args.botId : undefined;
    target = id ? botName?.(id) : undefined;
  } catch { /* not JSON: no target */ }
  if (target) return `Waiting for your approval to send this to ${target}`;
  return action ? `Waiting for your approval: ${action}` : "Waiting for your approval";
}

/** An approval's action as the run's waiting line and outcome name it: an MCP
 * ask titled with the bare tool id (`agents__send_to_bot`) reads as words
 * ("send to bot"), never the id itself. */
export function routineAskAction(summary: string | undefined, mcpTool?: string): string | undefined {
  const text = redactSecretsInText(summary ?? "").replace(/\s+/g, " ").trim();
  const bareId = /^(?:mcp__)?[a-z][\w-]{0,63}__[a-z][a-z0-9_]{0,63}$/i;
  const id = text && (text === mcpTool || bareId.test(text)) ? text : !text && mcpTool ? mcpTool : undefined;
  if (id) {
    const name = id.replace(/^mcp__/i, "").split("__").pop() ?? id;
    return name.replace(/[_-]+/g, " ").trim() || undefined;
  }
  return text.slice(0, 500) || undefined;
}

export interface RoutineRequest {
  id?: string;
  attention: string;
  approval?: string;
}

/** Keep the original wait clock until the last overlapping request settles. */
export function updateRoutineRequests(
  trouble: { asks?: RoutineRequest[]; unanswered?: string[] },
  event: Extract<RuntimeEvent, { type: "request.opened" | "request.resolved" }>,
  botName?: (botId: string) => string | undefined,
): string | undefined {
  const asks = trouble.asks ??= [];
  const id = event.requestId;
  if (event.type === "request.opened") {
    if (!id || !asks.some((ask) => ask.id === id)) {
      const action = routineAskAction(event.summary, event.mcpTool);
      asks.push({ id, attention: routineWaitingLine(event, action, botName), approval: event.requestType === "question" ? undefined : action });
    }
  } else {
    let index = id ? asks.findIndex((ask) => ask.id === id) : 0;
    if (index < 0) index = asks.findIndex((ask) => !ask.id);
    const action = index < 0 ? undefined : asks.splice(index, 1)[0]?.approval;
    // An unanswered approval is a run outcome, not an engine error.
    if (action && event.source === "timeout") {
      const list = trouble.unanswered ??= [];
      if (!list.includes(action) && list.length < 10) list.push(action);
    }
  }
  return asks[0]?.attention;
}
