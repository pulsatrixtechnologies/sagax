import { parseQuizInput, QUIZ_PRESENTATION, quizScore, type QuizAnswered, type QuizRef, type WidgetQuizKey } from "../../shared/widget-quiz.ts";
import { redactSecretsInText } from "../redact.ts";
import type { Message } from "../store.ts";
import type { AgentCardResult, AgentCardStore } from "./chat-card-types.ts";
import { WIDGET_LIMITS, type WidgetRoot } from "../../shared/widget.ts";

function words(french: boolean) {
  return french
    ? { quiz: "Quiz", question: "Question", of: "sur", score: "Score", done: "Terminé", right: "Bonne réponse", wrong: "Mauvaise réponse" }
    : { quiz: "Quiz", question: "Question", of: "of", score: "Score", done: "Finished", right: "Right", wrong: "Wrong" };
}

type Root = Record<string, unknown> & { questions: { question: string; options: string[] }[]; answers: QuizAnswered[]; step: number; title?: string; french?: boolean };

/** The row's text, for a client without the card: the question on screen, then the score. Never the right answer
 * of a question the person has not answered. */
function fallback(root: Root): string {
  const w = words(root.french === true);
  const total = root.questions.length;
  const head = root.title ? `${w.quiz}: ${root.title}` : w.quiz;
  const score = `${w.score} ${quizScore(root.answers)}/${root.answers.length}`;
  if (root.step >= total) return `${head} · ${w.done} · ${w.score} ${quizScore(root.answers)}/${total}`;
  const asked = root.questions[root.step]!;
  const given = root.answers[root.step];
  const options = asked.options.map((option, index) => `${String.fromCharCode(65 + index)}. ${option}`).join("\n");
  const verdict = given ? `\n${given.correct ? w.right : w.wrong}: ${String.fromCharCode(65 + given.right)}. ${asked.options[given.right]}${given.explanation ? `\n${given.explanation}` : ""}` : "";
  return `${head} · ${w.question} ${root.step + 1} ${w.of} ${total}${root.answers.length ? ` · ${score}` : ""}\n${asked.question}\n${options}${verdict}`;
}

export function postQuiz(args: { store: AgentCardStore; threadId: string; root: WidgetRoot; french: boolean; authored?(messageId: string): void }): AgentCardResult {
  const input = parseQuizInput(args.root);
  if (!input.ok) return { ...input, status: 400 };
  const { title, questions } = input.value;
  const shown: Root = {
    type: "Card", presentation: QUIZ_PRESENTATION, french: args.french, step: 0, answers: [],
    ...(title ? { title: redactSecretsInText(title) } : {}),
    questions: questions.map(({ question, options }) => ({ question: redactSecretsInText(question), options: options.map((option) => redactSecretsInText(option)) })),
  };
  const quiz: WidgetQuizKey = { key: questions.map(({ answer, explanation }) => ({ answer, ...(explanation ? { explanation: redactSecretsInText(explanation) } : {}) })) };
  const widget = { v: 1 as const, root: shown as unknown as WidgetRoot, quiz };
  if (JSON.stringify(widget).length > WIDGET_LIMITS.bytes) return { ok: false, status: 400, error: "The quiz is too large for one card. Ask fewer or shorter questions." };
  const message = args.store.appendMessage(args.threadId, { role: "bot", kind: "text", text: fallback(shown), widget });
  args.authored?.(message.id);
  return { ok: true, messageId: message.id };
}

/** The row as a client may see it: no right answer, no explanation of a question not yet answered. */
export function stripQuizKey<T>(message: T): T {
  const widget = (message as { widget?: { quiz?: unknown } } | null)?.widget;
  if (!widget || !("quiz" in widget)) return message;
  const { quiz: _quiz, ...rest } = widget;
  return { ...message, widget: rest };
}

/** A whole number from a press value, which the wire carries as text. */
const whole = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) ? value : typeof value === "string" && /^\d{1,4}$/.test(value) ? Number(value) : undefined;

export function decideQuiz(args: {
  store: Pick<AgentCardStore, "patchMessage">;
  threadId: string;
  message: Message;
  ref: QuizRef;
  values?: Record<string, unknown>;
  sendId?: string;
}): { ok: true; message: Message } | { ok: false; status: 400 | 409; error: string } {
  const { message, ref, sendId } = args;
  const widget = message.widget!;
  const root = widget.root as unknown as Root;
  const key = widget.quiz?.key;
  if (!key || !Array.isArray(root.questions) || !Array.isArray(root.answers) || typeof root.step !== "number") {
    return { ok: false, status: 409, error: "This quiz is incomplete." };
  }
  const total = root.questions.length;
  const save = (next: Root) => {
    const patched = args.store.patchMessage(args.threadId, message.id, { text: fallback(next), widget: { ...widget, root: next as unknown as WidgetRoot } });
    return patched ? { ok: true as const, message: patched } : { ok: false as const, status: 409 as const, error: "The quiz is no longer in this conversation." };
  };
  if (ref === "answer") {
    const question = whole(args.values?.question);
    const choice = whole(args.values?.choice);
    const open = root.answers.length;
    if (question === undefined || choice === undefined) return { ok: false, status: 400, error: "Choose one of the answers." };
    if (question < open) {
      // the same press sent again is the same answer; a different one never changes the score
      const earlier = root.answers[question]!;
      if (sendId && earlier.sendId === sendId) return { ok: true, message };
      return { ok: false, status: 409, error: "This question already has an answer." };
    }
    if (question !== open || open >= total || root.step !== open) return { ok: false, status: 409, error: "That is not the question on screen." };
    const options = root.questions[open]!.options;
    if (choice >= options.length) return { ok: false, status: 400, error: "Choose one of the answers." };
    const right = key[open]!;
    const given: QuizAnswered = {
      choice, right: right.answer, correct: choice === right.answer,
      ...(right.explanation ? { explanation: right.explanation } : {}), ...(sendId ? { sendId } : {}),
    };
    return save({ ...root, answers: [...root.answers, given] });
  }
  // next: only from a question that has its correction on screen
  // a Next sent again, after the card already moved on, changes nothing
  const from = whole(args.values?.question);
  if (root.step >= total || (from !== undefined && from < root.step)) return { ok: true, message };
  if (root.answers.length <= root.step) return { ok: false, status: 409, error: "Answer this question first." };
  return save({ ...root, step: root.step + 1 });
}
