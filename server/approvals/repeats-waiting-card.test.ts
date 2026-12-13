import { describe, expect, it } from "vitest";
import type { Message } from "../store.ts";
import { waitingCardOpen } from "./waiting-card-skip.ts";
import { repeatsWaitingCard } from "./repeats-waiting-card.ts";
import { closedAskCard } from "../widgets/ask-choice-keys.ts";
import { SUPERSEDED_QUESTION_EN, SUPERSEDED_QUESTION_FR, supersededAnswerRefusal } from "../../shared/superseded-card.ts";
import { liveDecisionRefusal } from "../../shared/live-approval.ts";
import type { AskFact } from "../../shared/ask-question.ts";

function fact(id: string): AskFact {
  return { label: "Time", value: id, record: { product: "tickets", kind: "time_block", id } };
}

function row(over: {
  id: string;
  at: number;
  threadId?: string;
  botId?: string;
  question?: string;
  facts?: readonly AskFact[];
  askKey?: string;
  routineId?: string;
  requestType?: "question" | "permission";
  answered?: string;
  askTo?: { id: string; name: string };
}): { threadId: string; message: Message } {
  const question = over.question ?? "How should I enter this missing time?";
  return {
    threadId: over.threadId ?? "run-a",
    message: {
      id: over.id,
      at: over.at,
      role: "bot",
      kind: "options",
      from: { botId: over.botId ?? "bot-1", name: "Bot", color: "#000" },
      card: {
        title: "Your bot has a question",
        subtitle: question,
        options: ["Enter it", "Skip"],
        requestId: over.id,
        requestType: over.requestType ?? "question",
        questionRequest: { version: 1, questions: [{ question, options: [{ label: "Enter it" }, { label: "Skip" }] }] },
        ...(over.facts ? { facts: over.facts } : {}),
        ...(over.askKey ? { askKey: over.askKey } : {}),
        ...(over.askTo ? { askTo: over.askTo } : {}),
        ...(over.routineId ? { answerLearning: { routineId: over.routineId, kind: "time" } } : {}),
        ...(over.answered ? { answered: over.answered } : {}),
      },
    } as Message,
  };
}

// D-20261213-013 replaces the normalized subject sweep. Reuse of a
// record, routine or key must never expire another open request.
describe("notification of a waiting card", () => {
  const common = { routineId: "time-entry", facts: [fact("tb-1")], askKey: "enter" };
  it.each([
    ["repeat", {}, true],
    ["routine in another thread", { threadId: "run-b" }, false],
    ["another record", { facts: [fact("tb-2")] }, false],
    ["another action", { askKey: "skip" }, false],
    ["another bot", { botId: "other" }, false],
    ["another audience", { askTo: { id: "other", name: "Other" } }, false],
    ["another kind", { requestType: "permission" as const }, false],
    ["other words", { question: "Enter it?" }, false],
    ["already answered", { answered: "yes" }, false],
  ] as const)("preserves each request and checks sound for %s", (_, change, quiet) => {
    const first = row({ ...common, id: "one", at: 1, ...change });
    const second = row({ ...common, id: "two", at: 2 });
    const rows = [first, second];
    const before = structuredClone(rows);
    const host = { openRequestCardRows: () => rows, cardAnswererId: () => "person" };
    expect(repeatsWaitingCard(host, { id: "bot-1" }, second.threadId, second.message)).toBe(quiet);
    expect(rows).toEqual(before);
    expect(waitingCardOpen(second.message.card)).toBe(true);
  });

  // Previously superseded cards still refuse late answers in both languages.
  function closed(note: string) {
    const first = row({ id: "q1", at: 1 });
    first.message.card = closedAskCard(first.message.card!, note);
    return first;
  }

  it("refuses an answer on a superseded card and writes nothing", () => {
    const first = closed(SUPERSEDED_QUESTION_EN);
    const writes: string[] = [];
    const refusal = supersededAnswerRefusal(first.message.card);
    expect(refusal).toBe(SUPERSEDED_QUESTION_EN);
    if (!refusal) writes.push("engine");
    expect(writes).toEqual([]);
    expect(first.message.card?.answered).toBeUndefined();
    expect(liveDecisionRefusal(first.message.card)).toBe(SUPERSEDED_QUESTION_EN);
    expect(liveDecisionRefusal({ title: "Approval needed", subtitle: "Run a command", options: ["Allow", "Deny"], requestId: "aged", tool: "Bash", expired: true })).toBe("The request is no longer open.");
  });

  it("words the closed card in French and refuses with that sentence", () => {
    const first = closed(SUPERSEDED_QUESTION_FR);
    expect(first.message.card?.answerNote).toBe(SUPERSEDED_QUESTION_FR);
    expect(supersededAnswerRefusal(first.message.card)).toBe(SUPERSEDED_QUESTION_FR);
    expect(liveDecisionRefusal(first.message.card)).toBe(SUPERSEDED_QUESTION_FR);
  });

});
