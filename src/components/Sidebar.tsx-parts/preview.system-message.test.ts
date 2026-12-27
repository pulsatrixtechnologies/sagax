import { expect, it } from "vitest";
import type { Bot, Group, Message } from "@/state/store";
import { groupPreview, preview } from "./preview";

const notice = "<SYSTEM_MESSAGE>internal log</SYSTEM_MESSAGE>";
const notification = "<SYSTEM_NOTIFICATION>internal note</SYSTEM_NOTIFICATION>";

it.each([
  [notice + "\nReady.", "Ready."],
  ["Report:\n" + notification + "\nReady.", "Report: Ready."],
  [notice, "Previous reply."],
])("skips internal notices in bot and group previews (#10885): %s", (body, expected) => {
  const messages = ["Previous reply.", body].map((text, at) => ({
    id: String(at), at, kind: "text", role: "bot", text, from: { botId: "b", name: "Scout" },
  })) as Message[];
  expect.soft(preview({ id: "b", messages } as Bot, messages, [])).toBe(expected);
  expect(groupPreview({ messages, memberIds: ["b"] } as Group, [], null, [])).toBe(`Scout: ${expected}`);
});
