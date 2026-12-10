import { WIDGET_LIMITS } from "./widget-limits.ts";
import type { WidgetRoot } from "./widget-node.ts";

/** A quiz is a Card with this presentation: one question at a time, graded by the server. */
export const QUIZ_PRESENTATION = "quiz";
export const QUIZ_REFS = ["answer", "next"] as const;
export type QuizRef = (typeof QUIZ_REFS)[number];
export const QUIZ_LIMITS = { questions: 20, options: 6, minOptions: 2, question: 300, option: 120, explanation: 500 } as const;

export function isQuizWidget(root: unknown): root is WidgetRoot & { type: "Card"; presentation: typeof QUIZ_PRESENTATION } {
  if (!root || typeof root !== "object") return false;
  const { type, presentation } = root as Record<string, unknown>;
  return type === "Card" && presentation === QUIZ_PRESENTATION;
}

/** What the bot sent for one question. `answer` is the index of the right option. */
export interface QuizQuestionInput {
  question: string;
  options: string[];
  answer: number;
  explanation?: string;
}

export function parseQuizInput(root: WidgetRoot):
  | { ok: true; value: { title?: string; questions: QuizQuestionInput[] } }
  | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error: `quiz: ${error}` });
  const { title, questions } = root as Record<string, unknown>;
  if (title !== undefined && (typeof title !== "string" || title.length > WIDGET_LIMITS.title)) return bad(`title must be text of at most ${WIDGET_LIMITS.title} characters.`);
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > QUIZ_LIMITS.questions) {
    return bad(`questions must hold 1 to ${QUIZ_LIMITS.questions} questions.`);
  }
  const out: QuizQuestionInput[] = [];
  for (const [index, raw] of questions.entries()) {
    const at = `questions[${index}]`;
    if (!raw || typeof raw !== "object") return bad(`${at} must be an object.`);
    const { question, options, answer, explanation } = raw as Record<string, unknown>;
    if (typeof question !== "string" || !question.trim() || question.length > QUIZ_LIMITS.question) {
      return bad(`${at}.question must be text of at most ${QUIZ_LIMITS.question} characters.`);
    }
    if (!Array.isArray(options) || options.length < QUIZ_LIMITS.minOptions || options.length > QUIZ_LIMITS.options ||
        options.some((option) => typeof option !== "string" || !option.trim() || option.length > QUIZ_LIMITS.option)) {
      return bad(`${at}.options must hold ${QUIZ_LIMITS.minOptions} to ${QUIZ_LIMITS.options} labels of at most ${QUIZ_LIMITS.option} characters.`);
    }
    if (!Number.isInteger(answer) || (answer as number) < 0 || (answer as number) >= options.length) {
      return bad(`${at}.answer must be the index (from 0) of the right option.`);
    }
    if (explanation !== undefined && (typeof explanation !== "string" || explanation.length > QUIZ_LIMITS.explanation)) {
      return bad(`${at}.explanation must be text of at most ${QUIZ_LIMITS.explanation} characters.`);
    }
    out.push({ question: question.trim(), options: options.map((option: string) => option.trim()), answer: answer as number,
      ...(typeof explanation === "string" && explanation.trim() ? { explanation: explanation.trim() } : {}) });
  }
  return { ok: true, value: { ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}), questions: out } };
}

/** The server-only half, never sent to a client: the right answer and the explanation of each question. */
export interface WidgetQuizKey {
  key: { answer: number; explanation?: string }[];
}

/** What a question shows once the person answered it. */
export interface QuizAnswered {
  choice: number;
  right: number;
  correct: boolean;
  explanation?: string;
  sendId?: string;
}

/** The card's own state, as the client reads it from `root` (no right answer before the person answers). */
export interface QuizView {
  title?: string;
  questions: { question: string; options: string[] }[];
  /** The question on screen. Equal to the number of questions once the quiz is over. */
  step: number;
  answers: QuizAnswered[];
}

export function quizView(root: WidgetRoot): QuizView | undefined {
  const { title, questions, step, answers } = root as Record<string, unknown>;
  if (!Array.isArray(questions) || !Array.isArray(answers) || typeof step !== "number") return undefined;
  return { ...(typeof title === "string" ? { title } : {}), questions: questions as QuizView["questions"], step, answers: answers as QuizAnswered[] };
}

export const quizScore = (answers: readonly QuizAnswered[]) => answers.filter((answer) => answer.correct).length;
