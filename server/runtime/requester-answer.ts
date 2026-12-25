// The delegating bot answers what the person's request already settled
// (#9796, D-20261220-148, M-20261220-022). A teammate's open question
// resumes the bot that handed it the work; in that turn, a message to that
// teammate opening with `ANSWER:` is its answer. Permissions never are:
// an approval card and a question that asks for one stay the person's, and so
// does anything that does not ask for a fact, a room, and outside work.
import type { CoordinatorHost, HandoffView, RoomAddress } from "./coordinator-types.ts";
import type { RuntimeStore } from "./store.ts";
import type { Assignment } from "./types.ts";

const ANSWER = /^\s*ANSWER:\s*(\S[\s\S]*)$/;

// Which questions ask for a fact is not guessed from forbidden words: any
// list of ways to ask leave has a hole. The whole question must be one of a
// few shapes that ask for a value and have no room for an action of anyone's.
// What fits none goes to the person, who was asked anyway.

const WORD = "[\\p{L}-]+";
/** The values a request states. */
const VALUE = "(?:(?:start|end|due|release|file|product|client|project|email|ticket|meeting|delivery|report)\\s+)?" +
  "(?:date|day|time|deadline|month|year|week|version|name|title|language|format|region|time\\s?zone|repository|repo|branch|environment|account|site|client|customer|project|folder|file|path|url|address|number|amount|currency|quantity|period|location|room)s?";
const SUBJECT = `(?:i|it|they|(?:the|this)\\s+${WORD}(?:\\s+${WORD})?)`;
/** Verbs that only take or show a value. */
const TAKES = "(?:use|carry|name|have|show|say|mention|list|state|quote|cite|read|cover|put|write|set|give|pick|choose|enter)";
const LEAD = `(?:(?:for|in|on)\\s+(?:the|this)\\s+${WORD}(?:\\s+${WORD}){0,2},\\s*|pour\\s+(?:le|la|les|ce|cette|ces)\\s+${WORD}(?:\\s+${WORD}){0,2},\\s*)?`;
const SHAPES = [
  // "which date", "what version should the notes name"
  `(?:which|what)\\s+${VALUE}(?:\\s+(?:should|does|do|will|would)\\s+${SUBJECT}\\s+${TAKES}|\\s+is\\s+(?:it|this|that))?`,
  // "what is the release date", "when is the deadline"
  `(?:what(?:['’]s|\\s+is)|when\\s+is)\\s+the\\s+${VALUE}`,
  `how\\s+many\\s+${WORD}\\s+(?:does|do|should)\\s+${SUBJECT}\\s+${TAKES}`,
  `who\\s+(?:should|is)\\s+the\\s+${WORD}\\s+(?:be\\s+addressed\\s+to|for)`,
  // "quelle date dois-je utiliser"
  "quel(?:le)?s?\\s+(?:date|jour|heure|échéance|version|nom|titre|langue|format|région|dépôt|branche|compte|client|projet|dossier|fichier|adresse|numéro|montant)s?(?:\\s+(?:dois-je|faut-il)\\s+(?:utiliser|mettre|écrire|indiquer|choisir|inscrire|nommer))?",
];
const ASKS_A_VALUE = new RegExp(`^${LEAD}(?:${SHAPES.join("|")})\\s*\\??$`, "iu");

/** Whether the bot that handed the work over may answer the question this
 * teammate waits on. It fails closed: the question is, whole, one that asks
 * for a value, inside the person's own work (a routine's too) and never in a
 * room, where teammates may be other people's. */
export function requesterMayAnswer({ question = "", origin, assignee }: Pick<Assignment, "question" | "origin" | "assignee">): boolean {
  if (assignee.destination.groupId !== undefined || origin.kind === "outside") return false;
  return ASKS_A_VALUE.test(question.trim());
}

/** The answer a message carries, when it opens with `ANSWER:`. */
function answerIn(message: string): string | undefined {
  return ANSWER.exec(message)?.[1]?.trim();
}

/** The teammate of this name whose open question this turn of `parent` was
 * handed, whatever thread the call would use: work opened in a thread of its
 * own is not where a plain call goes. With two open ones, handed or not, none
 * is picked.
 * "moved on": it has run again since, so what it asks now is not that one. */
function askingChild(store: Pick<RuntimeStore, "get" | "children">, parent: Assignment, botId: string): Assignment | "several" | "moved on" | undefined {
  const carried = (parent.carrying ?? []).map((id, at) => ({ child: store.get(id), turn: parent.carryingTurns?.[at] }))
    .filter((one): one is { child: Assignment; turn: number | undefined } => one.child?.assignee.botId === botId);
  const [one] = carried;
  // (one stopped on approval cards is not a question in words)
  const open = store.children(parent.id).filter((c) => c.assignee.botId === botId && c.status === "needs_input" && !c.cards?.length);
  if (carried.length > 1 || (one && open.some((c) => c.id !== one.child.id))) return "several";
  return one && one.child.status === "needs_input" && one.child.executions !== one.turn ? "moved on" : one?.child;
}

interface AnswerDeps {
  store: Pick<RuntimeStore, "get" | "children" | "all">;
  /** Runtime.answer, named here: importing Runtime closes an import cycle. */
  runtime: { answer(id: string, text: string, fromRequester?: boolean): boolean };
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
  if (!child || child === "moved on") {
    // Never hand "ANSWER: ..." over as new work while the question stays open.
    if (!child && !store.children(parent.id).some((open) => open.assignee.botId === target.botId && open.status === "needs_input")) return undefined;
    throw new Error(`That teammate's question was not handed to this turn: ${person()} answers it on its card. Nothing was answered or sent.`);
  }
  if (child === "several") throw new Error(`That teammate has more than one open question: ${person()} answers them on their cards. Nothing was answered or sent.`);
  // Answered already (by the person, or a repeat of this call).
  if (child.status !== "needs_input") return { node: view(child, parent), duplicate: true };
  // (a child that stopped on approval cards has run again: "moved on" above)
  if (!requesterMayAnswer(child)) {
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
