import { expect, it } from "vitest";
import { liveHistoryFrom, liveInitialInput } from "./live-call.ts";
import { callBrainRequest } from "./call-brain.ts";
import type { Message } from "../store.ts";

const scope = { principalId: "ada", botId: "one", threadId: "here", ownsCall: (id: string) => id === "mine" };
const rows = [
  { role: "user", kind: "text", text: "old" },
  { role: "bot", kind: "call", call: { botId: "one", principalId: "ada", callId: "a", title: "Budget", endReason: "hung-up" } },
  { role: "bot", kind: "call", call: { botId: "two", principalId: "ada", callId: "b", title: "wrong bot" } },
  { role: "bot", kind: "call", call: { botId: "one", principalId: "sam", callId: "c", title: "wrong person" } },
  { id: "request", role: "user", kind: "text", callId: "d", text: "withdrawn" },
  { role: "bot", kind: "text", requestMessageId: "request", text: "withdrawn answer" },
  { role: "bot", kind: "call", call: { botId: "one", principalId: "ada", callId: "d", title: "revoked", endReason: "signed-out" } },
  ...["mine", "other"].map(id => ({ role: "bot", kind: "text", text: "fallback", outbound: {
    kind: "call", id, result: { points: [id, "Tuesday  morning"] },
  } })),
  { role: "user", kind: "text", text: "Tuesday morning" },
  { role: "user", kind: "text", sender: { id: "sam" }, text: "private" },
] as unknown as Message[];

it("uses only authorized summaries and unique recent text from the active path", () => {
  expect(liveInitialInput(liveHistoryFrom(rows, scope)).map(m => m.content[0].text))
    .toEqual(["old", "Budget", "mine", "Tuesday morning"]);
});
it("counts summaries and messages together, including a zero preference", () => {
  const history = liveHistoryFrom(rows, scope);
  expect(liveInitialInput(history, 2).map(m => m.content[0].text)).toEqual(["mine", "Tuesday morning"]);
  expect(liveInitialInput(history, 0)).toEqual([]);
});

it("keeps the latest spoken request even when the assistant echoes it", () => {
  const request = callBrainRequest({ scope, bot: { name: "Ada" }, rows: [
    ...rows, { role: "bot", kind: "text", text: "Tuesday morning" },
  ] });
  expect(request.messages.at(-1)).toEqual({ role: "user", content: "Tuesday morning" });
  expect(JSON.stringify(request.messages)).toContain("Budget");
  expect(JSON.stringify(request.messages)).not.toContain("withdrawn");
});

it("keeps the history limit when several spoken lines arrive together", () => {
  const spoken = Array.from({ length: 10 }, (_, i) => ({ role: "user" as const, kind: "text" as const, text: String(i) }));
  const request = callBrainRequest({ scope, bot: { name: "Ada" }, rows: [...rows, ...spoken] });
  expect(request.messages.slice(1)).toEqual([{ role: "user", content: "2\n3\n4\n5\n6\n7\n8\n9" }]);
});
