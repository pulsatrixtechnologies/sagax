// The decision model's second job: what kind of work a request to a bot on
// Auto is, in place of Auto's keyword scores (server/models/model-auto.ts
// classifyTask).
//
// One Choice over the classes the words decide. The two facts Auto measures
// itself stay rules and are never asked: an attached image is `vision`, and
// a very long text or large files are `large-context`. The state is the
// request's words and the bot's title, nothing else.
//
// Acting on it: an answer in time is followed as it is, with no probability
// threshold. Any failure at all (the switch off, the job off, no key, a
// timeout, an error, an answer that was never offered) falls back to the
// keywords, which is exactly what Auto does today. Nothing here throws.
import type { AutoTaskClass } from "../../shared/auto-model.ts";
import type { Decider } from "./decider-contract.ts";
import type { DeciderFailure } from "./types.ts";

/** The same budget as room routing (room-routing.ts): a turn start takes
 * seconds anyway, and a slow answer is still usable within 1.5 s. */
export const TASK_CLASS_TIMEOUT_MS = 1_500;
export const TASK_CLASS_INSTRUCTIONS = "Which kind of task is this request?";

/** A class the decision model may answer. `large-context` is measured, never asked. */
export type DecidedTaskClass = Exclude<AutoTaskClass, "large-context">;

/** What each class means (docs/plans/2026-10-08-auto-model.md, "Classification"). */
export const TASK_CLASS_OPTIONS: Readonly<Record<DecidedTaskClass, string>> = {
  vision: "Vision: an explicit analysis of a screenshot, a picture or an image.",
  "long-reading": "Long reading: summarize, read or review a document, a PDF or a long text.",
  coding: "Coding: code, a refactor, a bug, a test, a stack trace, source files.",
  reasoning: "Reasoning: a plan, a design, an architecture, a strategy, a root cause, trade-offs.",
  automation: "Automation: tool-heavy work, such as run, sync, import, browse, a ticket, an API, a schedule.",
  quick: "Quick: a short lookup, format, translation or rename, or a short message that asks for nothing heavier.",
  general: "General: anything else, including a request for writing such as a letter or an email.",
};

const TITLE_MAX = 120;
/** The bound room routing puts on a new message (room-routing.ts). */
const REQUEST_MAX = 8_000;

export interface TaskClassInput {
  /** The request's words, attachment tags already taken out. */
  text: string;
  botTitle?: string;
}

export type TaskClassReading =
  | { kind: "class"; taskClass: DecidedTaskClass; probability: number }
  | { kind: "fallback"; reason: DeciderFailure | "no_text" };

export function isDecidedTaskClass(value: unknown): value is DecidedTaskClass {
  return typeof value === "string" && Object.hasOwn(TASK_CLASS_OPTIONS, value);
}

export function taskClassRequest(input: TaskClassInput) {
  const title = (input.botTitle ?? "").replace(/\s+/g, " ").trim();
  const state = {
    request: input.text.trim().slice(0, REQUEST_MAX),
    ...(title ? { bot_title: title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title } : {}),
  };
  return { state, question: { instructions: TASK_CLASS_INSTRUCTIONS, options: { ...TASK_CLASS_OPTIONS } } };
}

/** Ask once and turn the answer into a class. Never throws. */
export async function decideTaskClass(
  decider: Pick<Decider, "choose">,
  input: TaskClassInput,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<TaskClassReading> {
  try {
    if (!input.text.trim()) return { kind: "fallback", reason: "no_text" };
    const { state, question } = taskClassRequest(input);
    const result = await decider.choose("taskClass", state, question, {
      timeoutMs: options.timeoutMs ?? TASK_CLASS_TIMEOUT_MS,
      signal: options.signal,
    });
    if (!result.ok) return { kind: "fallback", reason: result.reason };
    const { choice, pTop } = result.answers;
    if (!isDecidedTaskClass(choice)) return { kind: "fallback", reason: "malformed" };
    return { kind: "class", taskClass: choice, probability: pTop };
  } catch {
    return { kind: "fallback", reason: "malformed" };
  }
}
