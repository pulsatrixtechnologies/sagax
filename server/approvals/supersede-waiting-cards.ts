// When a new waiting card is raised, older cards still waiting for the same
// person, from the same bot, about the same subject are closed. One close
// only: the card is patched with closedAskCard (expired, no options, the
// replacement line). The store's message.patch hook already withdraws the
// notice and settles the waiting activity (settledCardRequest). A card the
// person already answered is left as it is.
//
// Same subject (M-20261210-023): the same routine, or the same conversation
// when the card is not from a routine, AND the same subject key.
// The subject key is the record or records the card names (a fact's record,
// or a record link in the card text, recordText or question: a ticket, a
// time block, a schedule entry). When the card names none, it is the card's
// own idempotency key (askKey). When it has none, it is the normalised
// question text.
//
// A card addressed to one person of a room (#4219 askTo) belongs to that
// person alone: another person's card about the same record never closes
// it, the same way only its addressee may answer it.
import type { Message } from "../store.ts";
import { closedAskCard, askTextKey } from "../widgets/ask-choice-keys.ts";
import { waitingCardOpen } from "./waiting-card-skip.ts";
import { isRoom } from "../rooms/room-ask-cards.ts";
import { mentionsRecordScheme, parseRecordLink, recordKey, validRecordRef } from "../../shared/record-cards.ts";
import { supersededQuestionNote } from "../../shared/superseded-card.ts";

type Card = NonNullable<Message["card"]>;

export interface SubjectCard {
  botId: string;
  personId: string;
  threadId: string;
  routineId?: string;
  askKey?: string;
  question: string;
  recordKeys: readonly string[];
  /** The person a room card is addressed to (askTo.id), when it is one. */
  addresseeId?: string;
}

export interface SupersedeResult {
  closedRequestIds: string[];
  /** The new card repeats a question just closed: do not ring again. */
  quiet: boolean;
  /** A card was closed: the notification of its conversation is stale and
   * its replacement shows over it (notify: false, one ask at a time). */
  replaced: boolean;
}

interface RaisedCard {
  threadId: string;
  messageId: string;
  at: number;
  botId: string;
  personId: string;
  routineId?: string;
  question: string;
}

interface SupersedeDeps {
  raised: RaisedCard;
  rows: readonly { threadId: string; message: Message }[];
  botOf(threadId: string, message: Message): string;
  personOf(threadId: string, message: Message): string;
  routineOf(threadId: string, message: Message): string | undefined;
  /** The conversation's record, when it has one (a room: store.groupByThread). */
  roomOf?(threadId: string): { dm?: boolean; peopleDm?: boolean } | undefined;
  patch(threadId: string, messageId: string, card: Card): void;
  forget?(threadId: string, requestId: string): void;
  locale?: string;
}

/** The question a card asks, for the identical-text check. */
export function questionTextOf(card: Card | undefined, fallback = ""): string {
  const questions = card?.questionRequest?.questions;
  if (questions?.length) {
    const asked = questions.map((row) => (typeof row.question === "string" ? row.question.trim() : "")).filter(Boolean);
    if (asked.length) return asked.join("\n");
  }
  if (typeof card?.subtitle === "string" && card.subtitle.trim()) return card.subtitle.trim();
  if (typeof card?.title === "string" && card.title.trim()) return card.title.trim();
  return fallback.trim();
}

function recordKeysIn(text: string): string[] {
  if (!mentionsRecordScheme(text)) return [];
  const keys: string[] = [];
  for (const match of text.matchAll(/sagax:\/\/record\/[^\s)]+/gi)) {
    const ref = parseRecordLink(match[0]);
    if (ref) keys.push(recordKey(ref));
  }
  return keys;
}

/** Records a card names: fact records, then record links in its text. */
export function recordKeysOf(message: Message): string[] {
  const keys = new Set<string>();
  const card = message.card;
  for (const fact of card?.facts ?? []) {
    if (validRecordRef(fact.record)) keys.add(recordKey(fact.record));
  }
  const texts: string[] = [];
  if (typeof message.recordText === "string") texts.push(message.recordText);
  if (typeof message.text === "string") texts.push(message.text);
  // #4507: a question's record link rides in the question text, not in the
  // message text (#4238 never copies recordText onto the card).
  for (const question of card?.questionRequest?.questions ?? []) {
    if (typeof question.question === "string") texts.push(question.question);
  }
  if (typeof card?.title === "string") texts.push(card.title);
  if (typeof card?.subtitle === "string") texts.push(card.subtitle);
  for (const fact of card?.facts ?? []) {
    if (typeof fact.value === "string") texts.push(fact.value);
  }
  for (const text of texts) {
    for (const key of recordKeysIn(text)) keys.add(key);
  }
  return [...keys].sort();
}

/** The subject key. Records win over the card key, which wins over the text. */
export function subjectKeyOf(card: Pick<SubjectCard, "recordKeys" | "askKey" | "question">): string {
  if (card.recordKeys.length) return `records\n${card.recordKeys.join("\n")}`;
  const key = card.askKey?.trim();
  if (key) return `key\n${key}`;
  return `text\n${askTextKey(card.question)}`;
}

/** Same person, same bot, same routine (or the same conversation), same subject key. */
export function sameWaitingSubject(a: SubjectCard, b: SubjectCard): boolean {
  if (!a.botId || !b.botId || a.botId !== b.botId) return false;
  if (!a.personId || !b.personId || a.personId !== b.personId) return false;
  // An addressed room card is its addressee's alone: a card addressed to
  // another person never closes it, and it never closes theirs (#4219).
  for (const [self, other] of [[a, b], [b, a]] as const) {
    if (self.addresseeId && other.addresseeId && self.addresseeId !== other.addresseeId) return false;
  }
  if (a.routineId || b.routineId) {
    if (!a.routineId || a.routineId !== b.routineId) return false;
  } else if (a.threadId !== b.threadId) return false;
  return subjectKeyOf(a) === subjectKeyOf(b);
}

/** The person an addressed room card is for, or "" when it addresses no
 * one (a room's card reaches all its people, roomAskAudience). */
function addresseeOf(threadId: string, card: Card | undefined, deps: SupersedeDeps): string {
  const addressed = typeof card?.askTo?.id === "string" ? card.askTo.id.trim() : "";
  if (!addressed) return "";
  return isRoom(deps.roomOf?.(threadId)) ? addressed : "";
}

function described(threadId: string, message: Message, deps: SupersedeDeps): SubjectCard {
  const card = message.card;
  const learned = card?.answerLearning?.routineId;
  const routineId = deps.routineOf(threadId, message) || (typeof learned === "string" && learned ? learned : undefined);
  const askKey = typeof card?.askKey === "string" ? card.askKey.trim() : "";
  const addresseeId = addresseeOf(threadId, card, deps);
  return {
    botId: deps.botOf(threadId, message),
    personId: deps.personOf(threadId, message),
    threadId,
    ...(routineId ? { routineId } : {}),
    ...(askKey ? { askKey } : {}),
    ...(addresseeId ? { addresseeId } : {}),
    question: questionTextOf(card),
    recordKeys: recordKeysOf(message),
  };
}

function atOf(message: Message): number {
  return typeof message.at === "number" ? message.at : 0;
}

/** Close every older card still waiting on the same subject as `raised`.
 * The newest stays waiting. Returns whether the new card must stay quiet. */
export function supersedeOlderWaiting(deps: SupersedeDeps): SupersedeResult {
  const raised = deps.raised;
  if (!raised.botId || !raised.personId) return { closedRequestIds: [], quiet: false, replaced: false };
  const stored = deps.rows.find((row) => row.threadId === raised.threadId && row.message.id === raised.messageId);
  const fromStored = stored ? described(stored.threadId, stored.message, deps) : undefined;
  const raisedDesc: SubjectCard = {
    botId: raised.botId,
    personId: raised.personId,
    threadId: raised.threadId,
    ...(raised.routineId ? { routineId: raised.routineId } : fromStored?.routineId ? { routineId: fromStored.routineId } : {}),
    ...(fromStored?.askKey ? { askKey: fromStored.askKey } : {}),
    ...(fromStored?.addresseeId ? { addresseeId: fromStored.addresseeId } : {}),
    question: fromStored?.question || raised.question,
    recordKeys: fromStored?.recordKeys ?? recordKeysIn(raised.question),
  };
  const matches = deps.rows.filter((row) => waitingCardOpen(row.message.card) && sameWaitingSubject(raisedDesc, described(row.threadId, row.message, deps)));
  let keeper = { threadId: raised.threadId, messageId: raised.messageId, at: raised.at };
  for (const row of matches) {
    if (atOf(row.message) > keeper.at) keeper = { threadId: row.threadId, messageId: row.message.id, at: atOf(row.message) };
  }
  const keeperRow = matches.find((row) => row.threadId === keeper.threadId && row.message.id === keeper.messageId);
  const keeperText = askTextKey(keeperRow ? questionTextOf(keeperRow.message.card, raisedDesc.question) : raisedDesc.question);
  const note = supersededQuestionNote(deps.locale);
  const closedRequestIds: string[] = [];
  let quiet = keeper.messageId !== raised.messageId || keeper.threadId !== raised.threadId;
  for (const row of matches) {
    if (row.threadId === keeper.threadId && row.message.id === keeper.messageId) continue;
    const card = row.message.card;
    if (!card?.requestId || card.answered) continue;
    if (askTextKey(questionTextOf(card)) === keeperText) quiet = true;
    try {
      deps.patch(row.threadId, row.message.id, closedAskCard(card, note));
      deps.forget?.(row.threadId, card.requestId);
      closedRequestIds.push(card.requestId);
    } catch {
      // one card that cannot close never blocks the new one
    }
  }
  return { closedRequestIds, quiet, replaced: closedRequestIds.length > 0 };
}

/** Host fields the raise path already has. Missing pieces close nothing. */
export interface SupersedeHost {
  openRequestCardRows?: () => Array<{ threadId: string; message: Message }> | undefined;
  cardAnswererId?: (bot: unknown, threadId: string, card: Message["card"]) => string | undefined;
  botForApproval?: (threadId: string, message: Message) => { id?: string } | undefined;
  routines?: { runForThread?: (threadId: string) => { routineId?: string } | null | undefined };
  store?: {
    bot?: (id: string) => unknown;
    messagesFor?: (threadId: string) => readonly Message[];
    groupByThread?: (threadId: string) => { dm?: boolean; peopleDm?: boolean } | undefined;
    patchMessage?: (threadId: string, messageId: string, patch: { card: Card }) => unknown;
  };
  askMessageByRequest?: { delete?: (key: string) => void };
}

/** Close older waiting cards for the card just stored. Quiet when the new
 * question repeats one just closed, so the raise does not ring again. */
export function supersedeRaisedWaiting(host: SupersedeHost, input: RaisedCard & { locale?: string }): SupersedeResult {
  if (!input.botId || !input.personId || typeof host.store?.patchMessage !== "function") return { closedRequestIds: [], quiet: false, replaced: false };
  let rows: Array<{ threadId: string; message: Message }> = [];
  try {
    const listed = host.openRequestCardRows?.();
    if (Array.isArray(listed)) rows = listed.slice();
  } catch {
    return { closedRequestIds: [], quiet: false, replaced: false };
  }
  if (!rows.some((row) => row.threadId === input.threadId && row.message?.id === input.messageId)) {
    const message = host.store.messagesFor?.(input.threadId)?.find((row) => row.id === input.messageId);
    if (message) rows.push({ threadId: input.threadId, message });
  }
  const botOf = (threadId: string, message: Message): string => {
    const approved = host.botForApproval?.(threadId, message)?.id;
    return (typeof message.from?.botId === "string" && message.from.botId) || approved || "";
  };
  const personOf = (threadId: string, message: Message): string => {
    const approved = host.botForApproval?.(threadId, message);
    const stored = message.from?.botId && host.store?.bot ? host.store.bot(message.from.botId) : undefined;
    const bot = approved || stored;
    if (!bot || typeof host.cardAnswererId !== "function") return "";
    const person = host.cardAnswererId(bot, threadId, message.card);
    return typeof person === "string" ? person : "";
  };
  const routineOf = (threadId: string, message: Message): string | undefined => {
    const learned = message.card?.answerLearning?.routineId;
    if (typeof learned === "string" && learned) return learned;
    const run = host.routines?.runForThread?.(threadId);
    return typeof run?.routineId === "string" && run.routineId ? run.routineId : undefined;
  };
  const roomOf = (threadId: string) => host.store?.groupByThread?.(threadId);
  const result = supersedeOlderWaiting({
    raised: input,
    rows,
    botOf,
    personOf,
    routineOf,
    roomOf,
    patch: (threadId, messageId, card) => { host.store!.patchMessage!(threadId, messageId, { card }); },
    forget: (threadId, requestId) => { host.askMessageByRequest?.delete?.(`${threadId}:${requestId}`); },
    locale: input.locale,
  });
  return result;
}
