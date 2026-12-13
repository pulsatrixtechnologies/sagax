// Waiting cards that ask the same thing are grouped, never closed
// (D-20261212-104).
//
// One rule, one key. Two cards are the same question only when
// waitingCardKey gives both the same string, and that string holds the
// card exactly as it is carried: every name and every value, character for
// character, in its own place, at every depth. The arguments, the
// questions, the options, an identifier, a date, the title, the facts and
// any field nobody listed are all read the same way, by one encoder
// (`exactly`). Nothing is normalized: not letter case, not spaces, not the
// composition of an accent, not the spelling of a number inside the
// arguments. Nothing is guessed. Any difference leaves the cards apart: the
// failure is a missed group, never a wrong one. A card that cannot be read
// has no key and is never grouped.
//
// One thing is left out, in one place (`withoutEnvelope`): the card's own
// envelope, which is its request id, its message ids, and when it expires
// or was last reminded or read. It is a list of known paths (`ENVELOPE`),
// not of names: seven names on the card itself (or on the attention block
// or the input request, when that is the card), and the address a card
// shown in another conversation keeps of its original, or the original of
// its view. The same name on any other path is part of the question.
//
// A card is whatever waits: a question or permission card, a question in
// words, an input request, and a routine run's form (its whole tree and
// its words).
//
// Members of a group have equal keys, so the visible card shows what each
// member shows: every question and every choice. Each member keeps its own
// card and its own answer. Nothing here closes, hides or answers a card.
//
// The served list stays flat. A count and a hold read every open card.
// Every surface that lists cards builds its face with waitingCardFace and
// groups with groupWaitingCards, or applies the groupHead mark this module
// writes for a client that cannot run it.
import type { InboxApproval } from "./approvals-inbox.ts";
import type { ServedWaitingItem } from "./waiting-item.ts";

/** One question a card carries: its words and its choices, in order, as written. */
export interface WaitingCardQuestion {
  text: string;
  options: readonly string[];
}

export interface WaitingCardFace {
  /** The card's own id in its list. Not part of the question. */
  key: string;
  /** When the card was raised. Only orders the cards of a group. */
  at: number;
  botId: string;
  threadId: string;
  kind: string;
  /** A sub-agent title, or "" when the card is the conversation's own. */
  scope: string;
  /** Every question the card shows, in order. A card without a question list shows its own lines as one question. Not in the key: the key holds the whole card. */
  questions: readonly WaitingCardQuestion[];
  /** Everything the card carries but its envelope, encoded exactly. Undefined when the card cannot be read: such a card is never grouped. */
  asked: string | undefined;
}

export interface WaitingCardGroup<T> {
  /** The newest card. Always listed. */
  visible: T;
  /** Older cards with the same key, newest first. Listed only while the group is open. */
  folded: readonly T[];
}

/** What a surface hands over to get a face: where the card sits, and its message as the conversation shows it. */
export interface WaitingCardSource {
  key: string;
  at: number;
  botId: string;
  threadId: string;
  kind: string;
  scope?: string;
  message: unknown;
}

const UNREADABLE = Symbol("unreadable");
/** A form's tree nests deeper than a card. Past this depth a value is unreadable. */
const MAX_DEPTH = 64;
/**
 * The card's own envelope, as paths from the card: its request id, its
 * message ids, and when it expires or was last reminded or read. The only
 * paths a key leaves out, and only through withoutEnvelope.
 */
const OWN: readonly (readonly string[])[] = [["requestId"], ["messageId"], ["sourceMessageId"], ["expiresAt"], ["remindedAt"], ["factsAt"], ["checkRunId"]];
/**
 * A permission card shown in another conversation is a view: it keeps the
 * address of its original (that card's message and request), and the
 * original keeps the message of its view. Those ids differ on every copy
 * and name no part of the question. The original's conversation and its
 * grant scope stay in the key.
 */
const ENVELOPE: readonly (readonly string[])[] = [...OWN, ["approvalOrigin", "messageId"], ["approvalOrigin", "requestId"], ["approvalDestination", "messageId"]];

type Loose = Record<string, unknown>;

const loose = (value: unknown): Loose | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Loose : undefined;

const blank = (value: unknown): boolean => typeof value !== "string" || value.trim() === "";

/**
 * A value exactly as the wire carries it. Text, numbers and booleans stay
 * as they are. A list keeps its order and is marked as a list. A record
 * becomes its [name, value] pairs in source order and is marked as a
 * record, so a value never leaves its name and an empty record never reads
 * as an empty list. This function takes no list of names to leave out: it
 * cannot ignore anything, at any depth. What JSON does not carry reads the
 * way JSON writes it (an absent value is left out, a hole in a list is
 * null). Anything else is unreadable.
 */
function exactly(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : UNREADABLE;
  if (typeof value !== "object" || depth >= MAX_DEPTH) return UNREADABLE;
  if (Array.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value) {
      const next = exactly(item === undefined ? null : item, depth + 1);
      if (next === UNREADABLE) return UNREADABLE;
      items.push(next);
    }
    return ["list", items];
  }
  const pairs: unknown[] = [];
  for (const name of Object.keys(value)) {
    const item = (value as Loose)[name];
    if (item === undefined) continue;
    const next = exactly(item, depth + 1);
    if (next === UNREADABLE) return UNREADABLE;
    pairs.push([name, next]);
  }
  return ["record", pairs];
}

/** `own` without the value at `path`. Only the records on the way are copied; nothing else is touched. */
function without(own: Loose, path: readonly string[]): Loose {
  const [name, ...rest] = path;
  if (name === undefined || !(name in own)) return own;
  const kept: Loose = { ...own };
  if (rest.length === 0) delete kept[name];
  else {
    const inner = loose(own[name]);
    if (inner) kept[name] = without(inner, rest);
  }
  return kept;
}

/**
 * The card without its envelope. The one place anything is left out of a
 * key, and only at the paths it is given: whatever sits anywhere else is
 * handed over whole. A view's own grant key (`origin:` and its original's
 * message id) is one more spelling of that address; the original's grant
 * scope stays, under approvalOrigin.
 */
function withoutEnvelope(own: Loose | undefined, paths: readonly (readonly string[])[]): Loose | undefined {
  if (!own) return undefined;
  const origin = loose(own.approvalOrigin);
  const view = paths === ENVELOPE && origin && typeof origin.messageId === "string" && own.allowKey === `origin:${origin.messageId}`;
  return [...paths, ...(view ? [["allowKey"]] : [])].reduce((kept, path) => without(kept, path), own);
}

/**
 * True when the card's arguments can be read: none, a structure, or text
 * that is a JSON document. The key still holds them as the card carries
 * them. Text is compared as text, so a long number, a space or an escape
 * inside it is never lost to a parser.
 */
function argumentsReadable(raw: unknown): boolean {
  if (raw === undefined || raw === null) return true;
  if (typeof raw === "object") return true;
  if (typeof raw !== "string") return false;
  if (!raw.trim()) return true;
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}

/** Every label of a list of options, in order, as written. Undefined when the list or one option cannot be read. */
function optionLabels(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return undefined;
  const labels: string[] = [];
  for (const option of value) {
    const label = typeof option === "string" ? option : loose(option)?.label;
    if (blank(label)) return undefined;
    labels.push(label as string);
  }
  return labels;
}

/**
 * Every question the message shows, in order, each with all its options.
 * A question card gives its list. A permission, a proposal or a question
 * in words gives its own lines as one question. Undefined when a question
 * or an option cannot be read, or when the message asks nothing.
 */
function questionsOf(message: Loose): WaitingCardQuestion[] | undefined {
  const card = loose(message.card);
  const attention = loose(message.attention);
  const input = loose(message.inputRequest);
  if (card?.questionRequest !== undefined) {
    const list = loose(card.questionRequest)?.questions;
    if (!Array.isArray(list) || list.length === 0) return undefined;
    const questions: WaitingCardQuestion[] = [];
    for (const entry of list) {
      const text = loose(entry)?.question;
      const options = optionLabels(loose(entry)?.options);
      if (blank(text) || options === undefined) return undefined;
      questions.push({ text: text as string, options });
    }
    return questions;
  }
  let lines: unknown[] = [];
  let options: string[] | undefined = [];
  if (card) {
    lines = [loose(card.commandAllowlist)?.command, loose(card.plain)?.title, card.title, card.subtitle];
    options = optionLabels(card.options);
  } else if (attention) {
    if (attention.items !== undefined && !Array.isArray(attention.items)) return undefined;
    lines = (attention.items as unknown[] | undefined ?? []).map((line) => loose(line)?.text);
    options = optionLabels(attention.choices);
  } else if (input) {
    lines = [input.title, input.question];
  } else {
    // a form shows its tree; its words are the message's readable text
    return [{ text: typeof message.text === "string" ? message.text : "", options: [] }];
  }
  const text = lines.filter((line) => !blank(line)).join("\n");
  if (!text || options === undefined) return undefined;
  return [{ text, options }];
}

const UNREAD = { questions: [], asked: undefined } as const;

/** What the card asks, read off its message. Unread when the message carries no card, or one part of it cannot be read. */
function askedOf(message: unknown): Pick<WaitingCardFace, "questions" | "asked"> {
  const body = loose(message);
  const card = loose(body?.card);
  const attention = loose(body?.attention);
  const input = loose(body?.inputRequest);
  // a routine run's form: the whole tree waits, with the message's words
  const form = body?.kind === "widget" && loose(loose(body.widget)?.root) ? loose(body.widget) : undefined;
  if (!body || (!card && !attention && !input && !form)) return UNREAD;
  const questions = questionsOf(body);
  if (!questions || !argumentsReadable(card?.toolInput)) return UNREAD;
  const asked = exactly({
    kind: body.kind,
    text: body.text,
    recordText: body.recordText,
    recordTexts: body.recordTexts,
    from: loose(body.from)?.botId,
    card: withoutEnvelope(card, ENVELOPE),
    attention: withoutEnvelope(attention, OWN),
    inputRequest: withoutEnvelope(input, OWN),
    widget: form,
  });
  if (asked === UNREADABLE) return UNREAD;
  return { questions, asked: JSON.stringify(asked) };
}

/** The face of one waiting card: where it sits, and what its message asks. Every surface builds its face here. */
export function waitingCardFace(source: WaitingCardSource): WaitingCardFace {
  return {
    key: source.key,
    at: source.at,
    botId: source.botId,
    threadId: source.threadId,
    kind: source.kind,
    scope: source.scope ?? "",
    ...askedOf(source.message),
  };
}

/**
 * The canonical key, and the only place that decides whether two cards
 * are the same question: they are when their keys are the same string.
 * Undefined when the card cannot be read: such a card is never grouped.
 */
export function waitingCardKey(face: WaitingCardFace): string | undefined {
  if (face.asked === undefined || !face.botId || !face.threadId) return undefined;
  return JSON.stringify([
    ["bot", face.botId],
    ["conversation", face.threadId],
    ["kind", face.kind],
    ["scope", face.scope],
    ["asked", face.asked],
  ]);
}

/** True only when both cards have a key and the two keys are equal. */
export function waitingCardsAlike(left: WaitingCardFace, right: WaitingCardFace): boolean {
  const key = waitingCardKey(left);
  return key !== undefined && key === waitingCardKey(right);
}

interface Ranked<T> {
  item: T;
  at: number;
  index: number;
}

const newestFirst = <T>(left: Ranked<T>, right: Ranked<T>): number => right.at - left.at || right.index - left.index;

/** Groups the cards with one key under the newest. A group sits where its newest card sat. Every card stays in exactly one group. */
export function groupWaitingCards<T>(items: readonly T[], faceOf: (item: T) => WaitingCardFace): WaitingCardGroup<T>[] {
  const byKey = new Map<string, Ranked<T>[]>();
  const groups: Ranked<T>[][] = [];
  items.forEach((item, index) => {
    const face = faceOf(item);
    const key = waitingCardKey(face);
    const ranked = { item, at: face.at, index };
    const same = key === undefined ? undefined : byKey.get(key);
    if (same) {
      same.push(ranked);
      return;
    }
    const group = [ranked];
    groups.push(group);
    if (key !== undefined) byKey.set(key, group);
  });
  for (const group of groups) group.sort(newestFirst);
  groups.sort((left, right) => left[0]!.index - right[0]!.index);
  return groups.map((group) => ({ visible: group[0]!.item, folded: group.slice(1).map((ranked) => ranked.item) }));
}

/** Every card of a group, the visible one first. Each is answered through its own card. */
export function groupMembers<T>(group: WaitingCardGroup<T>): T[] {
  return [group.visible, ...group.folded];
}

/** Visible cards, plus the folded cards of a group the person has opened, in list order. */
export function listedWaitingCards<T>(groups: readonly WaitingCardGroup<T>[], open: ReadonlySet<string>, keyOf: (item: T) => string): T[] {
  const out: T[] = [];
  for (const group of groups) {
    out.push(group.visible);
    if (open.has(keyOf(group.visible))) out.push(...group.folded);
  }
  return out;
}

/** The face of a served waiting item. */
export function servedWaitingFace(item: ServedWaitingItem): WaitingCardFace {
  return waitingCardFace({ key: JSON.stringify([item.threadId, item.id]), at: item.at, botId: item.botId, threadId: item.threadId, kind: item.kind, message: item.message });
}

/** Group marks for a client that cannot run this module. A folded card names the newer card's id. Nothing is removed. */
export function withWaitingGroups(items: readonly ServedWaitingItem[]): ServedWaitingItem[] {
  const headOf = new Map<ServedWaitingItem, string>();
  for (const group of groupWaitingCards(items, servedWaitingFace)) {
    for (const folded of group.folded) headOf.set(folded, group.visible.id);
  }
  return items.map((item) => {
    const head = headOf.get(item);
    if (head === item.groupHead) return item;
    const { groupHead: _previous, ...flat } = item;
    return head ? { ...flat, groupHead: head } : flat;
  });
}

/** The face of one Inbox row. */
export function inboxWaitingFace(entry: InboxApproval): WaitingCardFace {
  return waitingCardFace({ key: entry.key, at: entry.at, botId: entry.botId, threadId: entry.threadId, kind: entry.kind, message: entry.message });
}
