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

// The check is a narrow shape, not a list of forbidden phrasings: what does
// not fit it goes to the person, who was asked anyway.

/** One question that opens on its question word ("which date", "à quelle
 * date"), after at most a lead-in clause ("for the notes, what version"),
 * with no second clause behind it. */
const OPENS_ON_A_FACT = /^(?:(?:for|on|in|à|de|sur|pour|dans)\s[^,:]*,\s*)?(?:(?:on|for|to|from|at|in|by|under|with|à|de|sur|pour|dans|avec)\s+)?(?:which|what|when|where|who|whose|how|quel(?:le)?s?|lequel|laquelle|lesquel(?:le)?s|quand|où|qui|combien|comment)(?![\p{L}])[^,:()\u2013\u2014]*$/iu;

/** The one way the bot may speak of itself: asking which value to take. */
const WHICH_TO_TAKE = /(?<![\p{L}])(?:(?:should|shall|do)\s+i\s+(?:use|put|set|write|name|give|choose|pick|enter|mention|quote|cite)|dois-je\s+(?:utiliser|mettre|écrire|indiquer|choisir|inscrire|nommer))(?![\p{L}])/iu;

/** Any other word that makes it more than a fact: the bot's own step, leave
 * to act, a second step, a proposal, or an approval. */
const MORE_THAN_A_FACT = /(?<![\p{L}])(?:i|we|me|us|my|our|mine|i['’]\p{L}+|we['’]\p{L}+|let['’]s|je|nous|moi|mon|ma|mes|notre|nos|j['’]\p{L}+|may|can|could|peux|peut|pouvons|pourrais|puis|and|or|then|unless|before|after|so|et|ou|avant|après|sinon|why\s+not|how\s+about|what\s+about|what\s+if|sounds?|feel|say|think|mind|agree|ok|okay|fine|alright|all\s+right|(?:good|safe|ready|free)\s+to|(?:your|ton|votre)\s+(?:go|yes|oui|blessing)|permission|allow(?:ed)?|approv\p{L}*|authori[sz]\p{L}*|confirm\p{L}*|consent|go[- ]ahead|sign[- ]off|autoris\p{L}*|accord|feu\s+vert)(?![\p{L}])|-(?:je|on|nous)(?![\p{L}])/iu;

/** "Which logs would you like deleted": a wish to act, put as a choice. */
const WANTS_IT_DONE = /(?<![\p{L}])(?:want|like|need|prefer|expect)s?\s+(?:\S+\s+){0,3}?(?:sent|published|deleted|removed|paid|pushed|merged|deployed|bought|shared|posted|cancelled|wiped|dropped)(?![\p{L}])/iu;

/** Whether the bot that handed the work over may answer the question this
 * teammate waits on. It fails closed: one fact asked outright, inside the
 * person's own work (a routine's too) and never in a room, where teammates
 * may be other people's. */
export function requesterMayAnswer({ question = "", origin, assignee }: Pick<Assignment, "question" | "origin" | "assignee">): boolean {
  if (assignee.destination.groupId !== undefined || origin.kind === "outside") return false;
  const sentences = question.split(/[.?!？！]+(?:\s+|$)|[;\n]/).map((sentence) => sentence.trim()).filter(Boolean);
  if (sentences.length !== 1 || !OPENS_ON_A_FACT.test(sentences[0]!)) return false;
  const rest = sentences[0]!.replace(WHICH_TO_TAKE, " ");
  return !MORE_THAN_A_FACT.test(rest) && !WANTS_IT_DONE.test(rest);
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
  store: Pick<RuntimeStore, "get" | "children" | "all">;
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
  const question = child.question ?? "";
  // Cards are closed by their words: other work of this thread parked on the
  // same ones keeps them up for the person.
  const shared = store.all({ nonTerminal: true, assigneeThreadId: child.assignee.destination.threadId })
    .some((other) => other.id !== child.id && other.status === "needs_input" && other.question === child.question);
  runtime.answer(child.id, answer, true);
  const node = view(store.get(child.id)!, parent);
  if (!shared) host.answeredByRequester?.(node, question);
  return { node, duplicate: true, answered: true };
}
