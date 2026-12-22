import { describe, expect, it } from "vitest";

import { requesterMayAnswer } from "./requester-answer.ts";
import type { Assignment } from "./types.ts";

const child = (question: string, patch: { groupId?: string; outside?: boolean } = {}) => ({
  question,
  origin: patch.outside ? { kind: "outside", source: "webhook", ref: "w" } : { kind: "person", source: "chat", ref: "t" },
  assignee: { botId: "builder", destination: { kind: "work_thread", threadId: "th", ...(patch.groupId ? { groupId: patch.groupId } : {}) } },
}) as Assignment;

describe("which questions the requesting bot may answer", () => {
  it.each([
    "which date?",
    "Which date should I use?",
    "For the release notes, what version should they name?",
    "Quelle date dois-je utiliser?",
  ])("a fact the request may state: %s", (question) => {
    expect(requesterMayAnswer(child(question))).toBe(true);
  });

  it.each([
    "May I publish them?",
    "Should the email go out now?",
    "Is it okay if I send it?",
    "OK if I push?",
    "Publish the notes now?",
    "Which of these may I delete?",
    "Which files do you approve for deletion?",
    "Which date is it, and can I send the invite?",
    "Which date is it? Send the invite now?",
    "Puis-je publier les notes?",
    "I will delete the branch unless you object.",
  ])("never a permission, or anything that does not ask for a fact: %s", (question) => {
    expect(requesterMayAnswer(child(question))).toBe(false);
  });

  it("never in a room, nor for work outside content started", () => {
    expect(requesterMayAnswer(child("which date?", { groupId: "g1" }))).toBe(false);
    expect(requesterMayAnswer(child("which date?", { outside: true }))).toBe(false);
  });
});
