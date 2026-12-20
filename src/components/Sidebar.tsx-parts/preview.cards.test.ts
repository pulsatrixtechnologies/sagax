import { expect, it } from "vitest";
import type { Group, Message } from "@/state/store";
import { groupPreview } from "./preview";

it.each(["question", "approval"])("names the latest room %s", (kind) => {
  const title = "Review changes";
  const card = kind === "question"
    ? { questionRequest: { questions: [{ question: title }] } }
    : { title, requestId: "request", tool: "Write" };
  const message = { id: "m", role: "bot", kind: "options", at: 1, from: { botId: "b", name: "Ada" }, card } as Message;
  expect(groupPreview({ messages: [message] } as Group, [], null, [])).toBe("Ada: " + title);
});
