// post_to_chat: on a live call the bot puts written content (lists, rules,
// code, links, identifiers) into the conversation through this one tool, and
// says only a short confirmation aloud. Same family shape as end_call: the
// definition here, the call through the internal route in agents-call.
import { describe, expect, it } from "vitest";

import { catalogProfileFromEnv, availableTools } from "../agents-catalog.ts";
import { callTool, type ToolCallContext } from "../agents-call.ts";
import { DEF_POST_TO_CHAT } from "./chat-post.ts";

function context(overrides: Partial<ToolCallContext> = {}): ToolCallContext {
  return {
    botId: "bot-voice",
    threadId: "thread-voice",
    depth: 0,
    coordinating: false, externalRuntime: false,
    sharedComputers: false,
    client: {
      api: async () => ({}),
      apiResponse: async () => ({ ok: true, status: 200, body: {} }),
    },
    ...overrides,
  };
}

describe("DEF_POST_TO_CHAT", () => {
  it("takes only text, which it requires", () => {
    expect(DEF_POST_TO_CHAT.name).toBe("post_to_chat");
    expect(DEF_POST_TO_CHAT.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["text"],
      properties: { text: { type: "string" } },
    });
    expect(Object.keys(DEF_POST_TO_CHAT.inputSchema.properties as object)).toEqual(["text"]);
  });
});

describe("the catalog shows post_to_chat only on a live call", () => {
  const shown = (env: Record<string, string>) =>
    (availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: "b1", ...env })) as { name: string }[]).some((tool) => tool.name === "post_to_chat");

  it("is absent from an ordinary turn's list and from the external runtime's, present while the thread is on a call", () => {
    expect(shown({ SAGAX_ROOM_TURN: "1", SAGAX_OWN_THREAD_CREATION: "1" })).toBe(false);
    expect(shown({ SAGAX_ROOM_TURN: "1", SAGAX_VOICE_CALL: "1" })).toBe(true);
    expect(shown({ SAGAX_EXTERNAL_RUNTIME: "1", SAGAX_VOICE_CALL: "1" })).toBe(false);
  });
});

describe("post_to_chat", () => {
  it("refuses a missing or blank text with the shape a retry needs", async () => {
    for (const args of [{}, { text: "" }, { text: "   " }]) {
      const result = await callTool("post_to_chat", args, context());
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(result.text).toContain("post_to_chat needs text");
    }
  });

  it("posts the trimmed verbatim text to the call's conversation route", async () => {
    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const result = await callTool("post_to_chat", { text: "  - one\n- two\n  " }, context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return {};
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("It is in the conversation");
    expect(calls).toEqual([
      { path: "/api/internal/voice-call/chat-post", body: { fromBotId: "bot-voice", fromThreadId: "thread-voice", text: "- one\n- two" } },
    ]);
  });

  it("refuses when there is no live call on this conversation, and an external runtime never reaches the route", async () => {
    const none = "There is no live call on this conversation. Do not call post_to_chat.";
    const route = context({
      client: {
        api: async () => { throw new Error(none); },
        apiResponse: async () => ({ ok: false, status: 409, body: { error: none } }),
      },
    });
    const refused = await callTool("post_to_chat", { text: "hello" }, route);
    expect(refused).toEqual({ text: none, isError: true });

    let called = false;
    const external = await callTool("post_to_chat", { text: "hello" }, context({
      externalRuntime: true,
      client: {
        api: async () => { called = true; return {}; },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(called).toBe(false);
    expect(external.isError).toBe(true);
    expect(external.text).toContain("no live call");
  });
});