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
    "Who should the report be addressed to?",
    "In the release notes, which date should I put?",
    "How many seats does the order cover?",
    "What is the release date?",
    "When is the deadline?",
    "which repository?",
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
    "When should the payment go out?",
    "Which card should I use to pay the invoice?",
    "Which command should I use to wipe the disk?",
    "Which files should be deleted?",
    "Who objects to deleting the logs?",
    "Who is against sending it?",
    "What is stopping the email from being sent?",
    "For deleting the production database now, which date?",
    "When is deleting the database going to be acceptable to you?",
    "Which date should the money leave?",
    "How about I delete the old branch?",
    "What if I just push it?",
    "What date should I send the invoice and may we pay it?",
    "When should I publish it?",
    "Which files do you want me to delete?",
    "Which card should I charge?",
    "Which option: publish now or not?",
    "What is left before I get your OK?",
    "Quand dois-je envoyer le courriel?",
    "Is the draft, which is attached, good to send?",
    "Will the report, which is ready, go out today?",
    "Which files should I permanently delete?",
    "Which date should I use before deleting the logs?",
    "What do you say I delete the logs?",
    "Who should I email?",
    "When may the post go live?",
    "Which logs would you like deleted?",
    "Why not ship it now?",
    "How does deleting the old data sound?",
    "Which version is final; I am sending it",
    "When is it safe to send the invoice?",
    "Which date should I use, and the card to charge?",
    "Quels fichiers vais-je effacer?",
    "Which branch are we deleting?",
  ])("never a permission, or anything that does not ask for a fact: %s", (question) => {
    expect(requesterMayAnswer(child(question))).toBe(false);
  });

  it("never in a room, nor for work outside content started", () => {
    expect(requesterMayAnswer(child("which date?", { groupId: "g1" }))).toBe(false);
    expect(requesterMayAnswer(child("which date?", { outside: true }))).toBe(false);
  });
});
