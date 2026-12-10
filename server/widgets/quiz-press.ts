import { QUIZ_REFS, type QuizRef } from "../../shared/widget-quiz.ts";
import type { Message } from "../store.ts";
import { decideQuiz, stripQuizKey } from "./quiz.ts";
import type { AgentCardStore } from "./chat-card-types.ts";

/** A press on a quiz card, answered here and never sent to the bot as a message. Undefined when the row is not a quiz. */
export function pressQuiz(args: {
  store: AgentCardStore;
  threadId: string;
  messageId: unknown;
  ref: unknown;
  rev: unknown;
  values: unknown;
  sendId?: string;
}): { status: number; body: Record<string, unknown> } | undefined {
  if (typeof args.messageId !== "string") return undefined;
  const message = args.store.messagesFor(args.threadId).find((row: Message) => row.id === args.messageId && row.role === "bot" && row.widget?.quiz);
  if (!message) return undefined;
  if (!QUIZ_REFS.includes(args.ref as QuizRef)) return { status: 409, body: { error: "This quiz has no such action." } };
  const values = args.values && typeof args.values === "object" ? args.values as Record<string, unknown> : undefined;
  const decision = decideQuiz({ store: args.store, threadId: args.threadId, message, ref: args.ref as QuizRef, values, sendId: args.sendId });
  return decision.ok ? { status: 200, body: { ok: true, threadId: args.threadId, widgetMessage: stripQuizKey(decision.message) } }
    : { status: decision.status, body: { error: decision.error } };
}
