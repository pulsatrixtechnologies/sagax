import { expect, it } from "vitest";
import type { WidgetRoot } from "../../shared/widget.ts";
import type { Message } from "../store.ts";
import type { AgentCardStore } from "./chat-card-types.ts";
import { createAgentCard } from "./chat-widgets.ts";
import { decideQuiz, postQuiz, stripQuizKey } from "./quiz.ts";

const input = {
  type: "Card", presentation: "quiz", title: "Geography",
  questions: [
    { question: "Largest ocean?", options: ["Atlantic", "Pacific", "Indian"], answer: 1, explanation: "It covers a third of the globe." },
    { question: "Smallest continent?", options: ["Europe", "Australia"], answer: 1 },
  ],
} as unknown as WidgetRoot;

function conversation() {
  const rows: Message[] = [];
  const store: AgentCardStore = {
    groupByThread: () => undefined,
    messagesFor: () => rows,
    appendMessage: (_thread, row) => { const made = { ...row, id: `m${rows.length}`, at: 0 } as Message; rows.push(made); return made; },
    patchMessage: (_thread, id, patch) => {
      const at = rows.findIndex((row) => row.id === id);
      if (at < 0) return null;
      rows[at] = { ...rows[at]!, ...patch };
      return rows[at]!;
    },
  };
  const posted = postQuiz({ store, threadId: "t", root: input, french: false });
  if (!posted.ok) throw new Error(posted.error);
  const row = () => rows.find((entry) => entry.id === posted.messageId)!;
  const press = (ref: "answer" | "next", values: Record<string, unknown>, sendId?: string) => decideQuiz({ store, threadId: "t", message: row(), ref, values, sendId });
  return { row, press, store };
}

it("keeps the right answers off the row a client reads", () => {
  const { row } = conversation();
  expect(row().widget?.quiz?.key).toEqual([{ answer: 1, explanation: "It covers a third of the globe." }, { answer: 1 }]);
  const shown = JSON.stringify(stripQuizKey(row()));
  expect(shown).not.toContain("quiz\":");
  expect(shown).not.toContain("third of the globe");
  expect(row().text).toContain("Largest ocean?");
  expect(row().text).not.toContain("Right");
});

it("grades on the server, keeps the score and never lets an answered question change", () => {
  const { row, press } = conversation();
  expect(press("next", { question: "0" })).toMatchObject({ ok: false, status: 409 });
  const wrong = press("answer", { question: "0", choice: "0" }, "send-1");
  expect(wrong.ok && wrong.message.widget?.root).toMatchObject({ step: 0, answers: [{ choice: 0, right: 1, correct: false, explanation: "It covers a third of the globe." }] });
  // the same press again is the same answer; another choice cannot change the score
  expect(press("answer", { question: "0", choice: "0" }, "send-1").ok).toBe(true);
  expect(press("answer", { question: "0", choice: "1" }, "send-2")).toMatchObject({ ok: false, status: 409 });
  expect(row().widget?.root.answers).toHaveLength(1);
  expect(press("answer", { question: "1", choice: "1" })).toMatchObject({ ok: false, status: 409 });
  expect(press("next", { question: "0" }).ok).toBe(true);
  expect(press("next", { question: "0" }).ok).toBe(true);
  expect(row().widget?.root.step).toBe(1);
  expect(press("answer", { question: "1", choice: "9" })).toMatchObject({ ok: false, status: 400 });
  expect(press("answer", { question: "1", choice: "1" }).ok).toBe(true);
  expect(row().text).toContain("Score 1/2");
  expect(press("next", { question: "1" }).ok).toBe(true);
  expect(row().widget?.root.step).toBe(2);
  expect(row().text).toBe("Quiz: Geography · Finished · Score 1/2");
});

it("refuses update_widget on a shown quiz with the quiz sentence, and leaves the key where it was", () => {
  const { row, store } = conversation();
  const before = structuredClone(row());
  const bot = { id: "scout", name: "Scout", color: "blue" as const };
  const update = (widget: unknown) => createAgentCard({
    store, bot, threadId: "t", input: { tool: "update_widget", widget_id: before.id, widget },
  });
  const refused = "A quiz is fixed once shown. Show a new one.";
  expect(update({ type: "Card", children: [{ type: "Text", value: "Replaced" }] })).toEqual({ ok: false, status: 409, error: refused });
  expect(update(input)).toEqual({ ok: false, status: 409, error: refused });
  expect(update({ type: "Card", presentation: "code_change", path: "notes.md", before: "a", after: "b" })).toEqual({ ok: false, status: 409, error: refused });
  expect(row()).toEqual(before);
});
