import { expect, it } from "vitest";
import { promptProgress } from "./progress.ts";

it("extends a slow prompt on real chunks and changed tool output, never heartbeats", () => {
  const progress = promptProgress();
  const update = (sessionUpdate: string, content: unknown) => progress({ method: "session/update", params: { update: { sessionUpdate, content, toolCallId: "garden" } } });
  expect(progress({ method: "ping" })).toBe(false);
  expect(update("agent_message_chunk", { text: "" })).toBe(false);
  expect(update("agent_message_chunk", { text: "Fern" })).toBe(true);
  expect(update("tool_call", [])).toBe(true);
  expect(update("tool_call_update", [])).toBe(false);
  expect(update("tool_call_update", [{ type: "content", content: { text: "Iris" } }])).toBe(true);
  expect(update("tool_call_update", [{ type: "content", content: { text: "Iris" } }])).toBe(false);
  expect(update("tool_call_update", [{ type: "content", content: { text: "Rose" } }])).toBe(true);
  expect(update("agent_message_chunk", { text: "Back" })).toBe(true);
});

it("counts a changed tool phase once even without output and ignores late repeats", () => {
  const progress = promptProgress();
  const tick = (status: string, rawOutput?: string) => progress({ method: "session/update",
    params: { update: { sessionUpdate: "tool_call_update", toolCallId: "a", status, rawOutput } } });
  expect(tick("pending")).toBe(true);
  expect(tick("pending")).toBe(false);
  expect(tick("in_progress")).toBe(true);
  expect(tick("in_progress", "Fern")).toBe(true);
  expect(tick("in_progress")).toBe(false);
  expect(tick("in_progress", "Fern")).toBe(false);
  expect(tick("completed")).toBe(true);
  expect(tick("in_progress", "Fern")).toBe(false);
  expect(tick("completed")).toBe(false);
});
