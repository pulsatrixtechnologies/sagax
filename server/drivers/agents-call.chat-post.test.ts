// M-20261215-044: the call's post_to_chat reaches the internal route like
// the other call tools, carrying its tool name the way a call line reads it
// (server/voice/call-line-check.ts): not a talk tool, so its client names it.
import { describe, expect, it } from "vitest";

import { AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { callTool, type ToolCallContext } from "./agents-call.ts";

describe("post_to_chat through the dispatcher", () => {
  it("posts through the call's route, its client naming the tool", async () => {
    const seen: Array<{ path: string; tool: string | undefined; body: Record<string, unknown> }> = [];
    const result = await callTool("post_to_chat", { text: "  step one\nstep two  " }, {
      botId: "b1", threadId: "t1", depth: 0, coordinating: false, externalRuntime: false, sharedComputers: false,
      client: {
        api: async (path, init) => {
          const headers = new Headers(init?.headers);
          seen.push({ path, tool: headers.get(AGENT_TOOL_HEADER) ?? undefined, body: JSON.parse(String(init?.body)) });
          return { posted: true };
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    });
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("It is in the conversation now");
    expect(seen.map((call) => call.path)).toEqual(["/api/internal/voice-call/chat-post"]);
    expect(seen[0]!.tool).toBe("post_to_chat");
    expect(seen[0]!.body).toEqual({ fromBotId: "b1", fromThreadId: "t1", text: "step one\nstep two" });
  });
});