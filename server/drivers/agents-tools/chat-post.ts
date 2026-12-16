// Agents tool family: post_to_chat, offered only on a live call (M-20261215-044).
// The definition and the call handler here, dispatched by agents-call.ts like
// the phone family. One tool, one way to put written content into the
// conversation a call belongs to: the internal route writes it through
// store.appendMessage; nothing else posts into a thread from a call.

import type { ToolCallContext, ToolCallResult } from "../agents-call-types.ts";
import type { Json } from "../agents-client.ts";

export const DEF_POST_TO_CHAT = {
    name: "post_to_chat",
    description:
      "Put written content (lists, rules, steps, code, links, tables, identifiers) into this conversation as a normal message, for the person to read after the call or in the app. Then say only one short sentence confirming it, never the content itself aloud. There is no live call unless this tool is in your list.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        text: { type: "string", description: "The content to post, verbatim, in the format it is meant to be read in." },
      },
      required: ["text"],
    },
  };

export const POST_TO_CHAT_TOOL_NAMES: ReadonlySet<string> = new Set(['post_to_chat'] as const);

/** Handle a tool of this family, or return null when the name is not ours. */
export async function callChatPostTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult | null> {
  if (!POST_TO_CHAT_TOOL_NAMES.has(name)) return null;
  const { botId: BOT_ID, threadId: THREAD_ID, externalRuntime: EXTERNAL_RUNTIME } = context;
  const { api } = context.client;
  const text = typeof args.text === "string" ? args.text.trim() : "";
  if (!text) return { text: "post_to_chat needs text: the content to put in the conversation.", isError: true };
  const none = "There is no live call on this conversation. Do not call post_to_chat.";
  if (EXTERNAL_RUNTIME) return { text: none, isError: true };
  try {
    await api("/api/internal/voice-call/chat-post", {
      method: "POST",
      body: JSON.stringify({ fromBotId: BOT_ID, fromThreadId: THREAD_ID, text }),
    });
    return { text: "It is in the conversation now. Say one short sentence confirming it, then go on." };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { text: message.includes("no live call") ? none : message, isError: true };
  }
}