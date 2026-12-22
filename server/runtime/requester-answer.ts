// The delegating bot answers what the person's request already settled
// (#9796, D-20261220-148, M-20261220-022). A teammate's open question
// resumes the bot that handed it the work; in that turn, a message to that
// teammate opening with `ANSWER:` is its answer. Permissions never are:
// an approval card and a question that asks for one stay the person's.
import { permissionQuestion } from "../../shared/permission-question.ts";
import type { CoordinatorHost, HandoffView, RoomAddress } from "./coordinator-types.ts";
import type { Runtime } from "./runtime.ts";
import type { RuntimeStore } from "./store.ts";
import type { Assignment } from "./types.ts";

const ANSWER = /^\s*ANSWER:\s*(\S[\s\S]*)$/;

/** A clause that asks to act, by how it opens: "may I send it when ready". */
const OPENS_ASKING = /^\s*(?:(?:may|can|could|shall|should|must)\s+(?:i|we)\b|(?:do|would)\s+you\s+(?:want|like)\s+(?:me|us)\b|(?:(?:is\s+it\s+)?ok(?:ay)?)\s+to\b|(?:puis-je|peux-je|pourrais-je|dois-je|devrais-je|est-ce\s+que\s+(?:je\b|j'|on\b|nous\b)))/i;

/** Whether the bot that handed the work over may answer this question. */
export function requesterMayAnswer(question: string): boolean {
  // a yes or no with no fact asked: the existing permission reading (#1819)
  if (permissionQuestion({ question, options: ["No", "-"] })) return false;
  return !question.split(/[,.?!;:]+|\s+(?:and|et)\s+/i).some((clause) => OPENS_ASKING.test(clause));
}

/** The answer a message carries, when it opens with `ANSWER:`. */
function answerIn(message: string): string | undefined {
  return ANSWER.exec(message)?.[1]?.trim();
}

/** The teammate, at this address, whose open question this turn of `parent`
 * was handed. */
function askingChild(store: Pick<RuntimeStore, "get">, parent: Assignment, target: { botId: string; threadId: string; groupId?: string }): Assignment | undefined {
  return (parent.carrying ?? []).map((id) => store.get(id)).find((child): child is Assignment => child !== undefined &&
    child.assignee.botId === target.botId && child.assignee.destination.threadId === target.threadId &&
    child.assignee.destination.groupId === target.groupId);
}

interface AnswerDeps {
  store: Pick<RuntimeStore, "get">;
  runtime: Pick<Runtime, "answer">;
  host: Pick<CoordinatorHost, "names" | "answeredByRequester">;
  view(a: Assignment, parent?: Assignment): HandoffView;
}

/** A message that answers the question this turn was handed. Undefined: an
 * ordinary hand-over. */
export function answerTeammate({ store, runtime, host, view }: AnswerDeps, parent: Assignment, target: RoomAddress, text: string):
  { node: HandoffView; duplicate: true; answered?: true } | undefined {
  const answer = answerIn(text);
  const child = answer === undefined ? undefined : askingChild(store, parent, target);
  if (answer === undefined || !child) return undefined;
  // Answered already (by the person, or a repeat of this call).
  if (child.status !== "needs_input") return { node: view(child, parent), duplicate: true };
  if (child.cards?.length || !requesterMayAnswer(child.question ?? "")) {
    const person = host.names(view(child, parent), view(parent, parent.parentId ? store.get(parent.parentId) : undefined)).person || "the person";
    throw new Error(`That question asks for permission: only ${person} answers it, on its card. It was not answered.`);
  }
  runtime.answer(child.id, answer, true);
  const node = view(store.get(child.id)!, parent);
  host.answeredByRequester?.(node);
  return { node, duplicate: true, answered: true };
}
