import { expect, it, vi } from "vitest";
import { createStreamHandlers } from "./session-stream.ts";
import { confirmedSessionModel } from "./session-model-controls.ts";
import { resetUnkeyedToolSeqForTests } from "./helpers.ts";
import type { AcpSession, AcpSupport } from "./types.ts";

it("retains the idle session's config without reporting a turn or accepting foreign updates", () => {
  const session = { sessionId: "demo", sessionConfigResult: { models: { currentModelId: "old" } } } as AcpSession;
  const emit = vi.fn();
  const { handleNotification } = createStreamHandlers({
    support: { modelVariants: true } as AcpSupport, threadId: "thread", getSession: () => session,
    emit, base: () => ({}), ACP_COMPACTION_COLLAPSE_RATIO: 0.5,
  });
  const notify = (sessionId: string, currentValue: string, isReplay = false) => handleNotification({
    method: "session/update", params: { sessionId, _meta: { isReplay },
      update: { sessionUpdate: "config_option_update", configOptions: [{ id: "model", currentValue }] } },
  });
  notify("demo", "new");
  notify("other", "foreign");
  notify("demo", "replayed", true);
  expect(confirmedSessionModel(session.sessionConfigResult, undefined)).toBe("new");
  expect(session.sessionConfigResult.models.currentModelId).toBe("old");
  expect(emit).not.toHaveBeenCalled();
});

const streamingTurn = () => ({
  state: { promptSent: true }, acknowledge: vi.fn(), flushAssistantText: vi.fn(),
  runningTools: new Set(), endedToolIds: new Set(), unkeyedToolIds: [] as string[],
  turn: { botId: "bot" }, turnId: "turn",
});

it("pairs an unkeyed tool's start and end across a non-terminal update", () => {
  resetUnkeyedToolSeqForTests();
  const current = streamingTurn();
  const events: any[] = [];
  const { handleNotification } = createStreamHandlers({
    support: {} as AcpSupport, threadId: "thread", getSession: () => ({ current }) as unknown as AcpSession,
    emit: (event) => { events.push(event); }, base: () => ({}), ACP_COMPACTION_COLLAPSE_RATIO: 0.5,
  });
  const send = (update: object) => handleNotification({ method: "session/update", params: { update } });
  send({ sessionUpdate: "tool_call", title: "echo" });
  send({ sessionUpdate: "tool_call_update", status: "in_progress" });
  send({ sessionUpdate: "tool_call_update", status: "completed", rawOutput: { output: "ok" } });
  // The in_progress update must not consume the queued synthetic id: only the
  // terminal update takes it, so the completion pairs with the start.
  const completed = events.filter((event) => event.type === "item.completed" && event.itemType === "tool");
  expect(completed.map((event) => event.itemId)).toEqual(["acp-tool-unkeyed-1"]);
});

it("keeps the app's own screen captures out of the chat through the stream", () => {
  const current = { ...streamingTurn(), mountedServers: ["computer"] };
  const events: any[] = [];
  const { handleNotification } = createStreamHandlers({
    support: {} as AcpSupport, threadId: "thread", getSession: () => ({ current }) as unknown as AcpSession,
    emit: (event) => { events.push(event); }, base: () => ({}), ACP_COMPACTION_COLLAPSE_RATIO: 0.5,
  });
  const send = (update: object) => handleNotification({ method: "session/update", params: { update } });
  const shot = { type: "image", data: "aW1n", mimeType: "image/png" };
  send({ sessionUpdate: "tool_call", toolCallId: "cap1", title: "mcp__computer__screenshot" });
  send({ sessionUpdate: "tool_call_update", toolCallId: "cap1", status: "completed", content: [shot] });
  send({ sessionUpdate: "tool_call", toolCallId: "cap2", title: "bridge.analyze" });
  send({ sessionUpdate: "tool_call_update", toolCallId: "cap2", status: "completed", content: [shot] });
  expect(events.filter((event) => event.type === "item.completed" && event.itemType === "tool")
    .map((event) => event.itemId)).toEqual(["cap1", "cap2"]);
  // The own capture's image never joins the chat; the ordinary tool's does.
  expect(events.filter((event) => event.itemType === "assistant_image").map((event) => event.data)).toEqual(["aW1n"]);
});
