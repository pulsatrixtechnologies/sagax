// The delegating bot answers what the person's request already settled
// (#9796, D-20261220-148, M-20261220-022). A teammate's open question
// resumes the bot that handed it the work; in that turn, a message to that
// teammate opening with `ANSWER:` is its answer. Permissions never are:
// an approval card and a question that asks for one stay the person's, and so
// does anything that does not ask for a fact, a room, and outside work.
import type { CoordinatorHost, HandoffView, RoomAddress } from "./coordinator-types.ts";
import type { Runtime } from "./runtime.ts";
import type { RuntimeStore } from "./store.ts";
import type { Assignment } from "./types.ts";

const ANSWER = /^\s*ANSWER:\s*(\S[\s\S]*)$/;

/** A sentence that asks for a fact: "which date", "for the notes, what
 * version", "à quelle date". */
const ASKS_FACT = /(?:^|[,:]\s*)(?:(?:on|for|to|from|at|in|by|à|de|sur|pour|dans|avec)\s+)?(?:which|what|when|where|who|whose|how|quel(?:le)?s?|lequel|laquelle|lesquel(?:le)?s|quand|où|qui|combien|comment)(?![\p{L}])/iu;

/** Words that make it a permission, wherever they stand. */
const PERMISSION = /(?<![\p{L}])(?:(?:may|can|could|shall)\s+(?:i|we)|puis-je|peux-je|pourrais-je|permission|allow(?:ed)?|approv\p{L}*|authori[sz]\p{L}*|confirm\p{L}*|consent|go[- ]ahead|sign[- ]off|autoris\p{L}*|accord|feu\s+vert)(?![\p{L}])/iu;

/** A step the bot would take itself, or a proposal or a yes-or-no put as a
 * question of fact: "when should I publish it", "how about I delete it". */
const ASKS_TO_DO = /(?<![\p{L}])(?:(?:(?:should|shall|must|do|may|can)\s+(?:i|we)|(?:want|like)\s+(?:me|us)\s+to|dois-je|devrais-je|doit-on)\s+(?:send|publish|push|delete|remove|drop|wipe|overwrite|pay|charge|transfer|buy|order|merge|deploy|release|post|share|cancel|envoyer|publier|supprimer|effacer|écraser|payer|acheter|commander|fusionner|déployer|partager|annuler)|how\s+about|what\s+about|what\s+if|et\s+si|or\s+not|ou\s+(?:non|pas)|(?:your|ton|votre)\s+(?:ok|okay|go|yes|oui|blessing))(?![\p{L}])/iu;

/** A clause that asks to act, by how it opens: "should the email go out". */
const OPENS_ASKING = /^\s*(?:(?:and|et)\s+)?(?:should|must|do|would|is\s+it|ok(?:ay)?|send|publish|push|delete|dois-je|devrais-je|est-ce\s+que)(?![\p{L}])/iu;

/** Whether the bot that handed the work over may answer the question this
 * teammate waits on. It fails closed: a fact asked outright, nothing that
 * reads as a permission, inside the person's own work (a routine's too) and
 * never in a room, where teammates may be other people's. */
export function requesterMayAnswer({ question = "", origin, assignee }: Pick<Assignment, "question" | "origin" | "assignee">): boolean {
  if (assignee.destination.groupId !== undefined || origin.kind === "outside" || PERMISSION.test(question) || ASKS_TO_DO.test(question)) return false;
  const sentences = (question.match(/[^.?!;]+[?]?/g) ?? []).filter((sentence) => sentence.trim());
  if (sentences.some((sentence) => sentence.split(/,|\s+(?=(?:and|et)\s)/i).some((clause) => OPENS_ASKING.test(clause)))) return false;
  if (sentences.some((sentence) => sentence.endsWith("?") && !ASKS_FACT.test(sentence.trim()))) return false;
  return sentences.some((sentence) => ASKS_FACT.test(sentence.trim()));
}

/** The answer a message carries, when it opens with `ANSWER:`. */
function answerIn(message: string): string | undefined {
  return ANSWER.exec(message)?.[1]?.trim();
}

/** The teammate of this name whose open question this turn of `parent` was
 * handed, whatever thread the call would use: work opened in a thread of its
 * own is not where a plain call goes. With two of them, none is picked. */
function askingChild(store: Pick<RuntimeStore, "get">, parent: Assignment, botId: string): Assignment | "several" | undefined {
  const carried = (parent.carrying ?? []).map((id) => store.get(id))
    .filter((child): child is Assignment => child !== undefined && child.assignee.botId === botId);
  return carried.length > 1 ? "several" : carried[0];
}

interface AnswerDeps {
  store: Pick<RuntimeStore, "get" | "children">;
  runtime: Pick<Runtime, "answer">;
  host: Pick<CoordinatorHost, "names" | "answeredByRequester">;
  view(a: Assignment, parent?: Assignment): HandoffView;
}

/** A message that answers the question this turn was handed. Undefined: an
 * ordinary hand-over. */
export function answerTeammate({ store, runtime, host, view }: AnswerDeps, parent: Assignment, target: RoomAddress, text: string):
  { node: HandoffView; duplicate: true; answered?: true } | undefined {
  const answer = answerIn(text);
  if (answer === undefined) return undefined;
  const child = askingChild(store, parent, target.botId);
  const person = () => host.names(view(parent), undefined).person || "the person";
  if (!child) {
    // Never hand "ANSWER: ..." over as new work while the question stays open.
    if (!store.children(parent.id).some((open) => open.assignee.botId === target.botId && open.status === "needs_input")) return undefined;
    throw new Error(`That teammate's question was not handed to this turn: ${person()} answers it on its card. Nothing was answered or sent.`);
  }
  if (child === "several") throw new Error(`That teammate has more than one open question: ${person()} answers them on their cards. Nothing was answered or sent.`);
  // Answered already (by the person, or a repeat of this call).
  if (child.status !== "needs_input") return { node: view(child, parent), duplicate: true };
  if (child.cards?.length || !requesterMayAnswer(child)) {
    throw new Error(`It was not answered: only ${person()} answers this question, on its card (a permission, or not a fact the request can state).`);
  }
  runtime.answer(child.id, answer, true);
  const node = view(store.get(child.id)!, parent);
  host.answeredByRequester?.(node);
  return { node, duplicate: true, answered: true };
}
