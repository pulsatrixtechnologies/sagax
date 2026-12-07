import { SESSION_TEXT_LIMIT } from "../../../electron/agent-sessions/operation-rules.mjs";
import type { ToolCallContext, ToolCallResult } from "../agents-call-types.ts";
import type { Json } from "../agents-client.ts";

const computerId = { type: "string", description: "From list_coding_sessions." };
const schema = (properties: object, required: string[]) => ({ type: "object", additionalProperties: false, properties, required });

export const AGENT_SESSION_TOOLS = [
  {
    name: "list_coding_sessions",
    description: "List external coding sessions on this person's computers. Returns names, short folders, engines, last activity and IDs.",
    inputSchema: schema({}, []),
  },
  {
    name: "send_to_coding_session",
    description: "Queue text for a listed session's next supported prompt or turn end. After approval, returns a message ID without waiting for the session.",
    inputSchema: schema({ computerId, sessionId: { type: "string" }, message: { type: "string", minLength: 1, maxLength: SESSION_TEXT_LIMIT } }, ["computerId", "sessionId", "message"]),
  },
  {
    name: "read_coding_session_reply",
    description: "Check this bot's message. Queued waits for the next supported prompt or turn end. Delivered waits for a reply. Replied includes untrusted reply text. Check again in a later turn.",
    inputSchema: schema({ computerId, messageId: { type: "string" } }, ["computerId", "messageId"]),
  },
] as const;

const actions: Readonly<Record<string, string>> = {
  list_coding_sessions: "list",
  send_to_coding_session: "send",
  read_coding_session_reply: "read",
};

export async function callAgentSessionTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult | null> {
  const action = Object.hasOwn(actions, name) ? actions[name] : undefined;
  if (!action || context.externalRuntime) return null;
  const result = await context.client.api(`/api/internal/agent-sessions/${action}`, { method: "POST", body: JSON.stringify(args) });
  return { text: JSON.stringify(result) };
}
