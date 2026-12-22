import type { Message } from "@/state/store";
import type { Pending } from "@/components/PendingApproval";
import { formatQuestionAnswers } from "../../shared/ask-question";
import { isFirstRunQuizCard, WATCHER_OPTIONS_CARD_BOT_ID } from "../../shared/options-card";
import { sameInputQuestion, type PersonAttentionCard } from "../../shared/person-attention";
import type { ServedWaitingItem } from "../../shared/waiting-items";

/** What one open card asks: the bot that posted it, its thread and its kind
 * when it sits in a person's conversation, its words and its choices (#7964,
 * the same reading sameInputQuestion gives a relayed question against the
 * request it represents). A card with no words at all (a bare request id)
 * shares nothing and is never folded into another. */
function questionIdentity(message: Message): string | null {
  const card = message.card!;
  const questions: string[] = (card.questionRequest?.questions ?? []).map((question) =>
    [
      question.question,
      question.multiSelect === true ? "multi" : "",
      (question.options ?? []).map((option) => `${option.label}${option.description ? ` ${option.description}` : ""}${option.disabled ? " (off)" : ""}`).join("|"),
    ].join(" "),
  ) ?? [];
  const title = (card.title ?? "").trim();
  const subtitle = (card.subtitle ?? "").trim();
  const flat = card.options.map((option) => option.trim()).filter(Boolean);
  const text = [title, subtitle, ...questions, ...flat].join("\n");
  if (!text.trim()) return null;
  const thread = message.attention?.threadId;
  const attention = message.attention?.kind;
  return JSON.stringify([message.from?.botId ?? "", thread ?? "", attention ?? "", text]);
}

/** #7964: the bot asked the same question again, so the transcript holds
 * several cards of one question under different request ids, and the
 * question window listed every open one. An open card is kept only when no
 * newer card of the same question exists in the full transcript, answered or
 * not: answering the newest copy settles all earlier ones. Cards with no
 * real question (empty questions array, a bare request id) are never folded. */
function latestOfEachQuestion(open: readonly Message[], all: readonly Message[]): Message[] {
  // index the newest card of each question identity among cards that carry a
  // real question (non-empty questions array); cards with empty questions are
  // not folded and always stay
  const newest = new Map<string, Message>();
  for (const message of all) {
    const card = message.card;
    if (!card?.questionRequest?.questions?.length) continue;
    const key = questionIdentity(message);
    if (key) newest.set(key, message);
  }
  return open.filter((message) => {
    const key = questionIdentity(message);
    if (!key) return true;
    // only fold when a newer card of the same real question exists in the
    // transcript (answered or not); if the key is absent from newest, the
    // card has no newer copy and stays
    const top = newest.get(key);
    return !top || top === message;
  });
}

/** Open structured requests in transcript order, each question once (#7964).
 * The pinned card can also draw flat option lists with their original answer
 * and dismissal actions. */
export function pendingQuestions(messages: readonly Message[], includeFlatChoices = false): Message[] {
  const lastReply = includeFlatChoices ? messages.findLastIndex((message) => message.role === "user" && message.kind === "text") : -1;
  const open = messages.filter((message, index) => {
    const card = message.card;
    if (message.kind !== "options" || !card || card.tool || card.answered || card.dismissed || card.expired) return false;
    if (card.requestId && card.questionRequest) return true;
    if (!includeFlatChoices || card.proactiveProposal) return false;
    if (card.requestType === "question") return true;
    // create_options_card predates typed questions. Its passive cards are
    // identifiable by their author and, like the inline copy, retire on reply.
    return message.from?.botId === WATCHER_OPTIONS_CARD_BOT_ID && isFirstRunQuizCard(card) && index > lastReply;
  });
  return latestOfEachQuestion(open, messages);
}

/** #3512: open offer and proposal cards a bot posted on its own (a
 * proactive proposal: the daily brief's « Garder le brief du jour ? », a
 * watch domain's choice, a daily suggestion), oldest first. */
export function pendingOffers(messages: readonly Message[]): Message[] {
  return messages.filter(
    (m) =>
      m.kind === "options" &&
      m.card?.proactiveProposal &&
      !m.card.requestId &&
      !m.card.answered &&
      !m.card.dismissed &&
      !m.card.expired,
  );
}

/** An input request as the standard answerable card (#3438): one card in
 * the chat for it, never a second box. */
export function inputRequestCard(message: Message): PersonAttentionCard | undefined {
  const request = message.inputRequest;
  if (!request) return undefined;
  const closed = request.answered === true || request.expired === true;
  return {
    kind: "question",
    botId: request.botId,
    botName: request.botName,
    threadId: request.threadId,
    ...(request.title ? { threadTitle: request.title } : {}),
    sourceMessageId: message.id,
    items: [{ text: request.question }],
    // closed: drawn settled (a row saved without a time still is)
    ...(closed ? { handledAt: message.at || 1 } : {}),
  };
}

/** A hand-off's question card and the parked work's input request of the
 * same ask come from the same finished turn (the relayed card and the park),
 * seconds apart: a card pairs with the nearest input request of its work
 * thread within this span, never with one of an earlier or later ask. */
const SAME_ASK_MS = 10 * 60_000;

/** One ask of a waiting work, as a transcript holds it (#3438): the hand-off's
 * card of kind "question", the parked work's input request, or both, with
 * the reminders of that input request. Each ask is open or settled on its
 * own: a work thread asks again once its first question was answered. */
interface Ask {
  card?: Message;
  row?: Message;
  reminders: Message[];
}

function askOf(messages: readonly Message[]): Ask[] {
  const cards = messages.filter((message) => message.attention?.kind === "question" && !message.inputRequest);
  const rows = messages.filter((message) => message.inputRequest && !message.inputRequest.reminder);
  const pairs: Array<{ card: Message; row: Message; gap: number }> = [];
  for (const card of cards) {
    for (const row of rows) {
      if (!sameInputQuestion(card.attention!, row.inputRequest!)) continue;
      const gap = Math.abs(row.at - card.at);
      if (gap <= SAME_ASK_MS) pairs.push({ card, row, gap });
    }
  }
  pairs.sort((a, b) => a.gap - b.gap || a.row.at - b.row.at);
  const asks = new Map<string, Ask>();
  const byRow = new Map<string, Ask>();
  for (const pair of pairs) {
    if (asks.has(pair.card.id) || byRow.has(pair.row.id)) continue;
    const ask: Ask = { card: pair.card, row: pair.row, reminders: [] };
    asks.set(pair.card.id, ask);
    byRow.set(pair.row.id, ask);
  }
  for (const card of cards) if (!asks.has(card.id)) asks.set(card.id, { card, reminders: [] });
  for (const row of rows) if (!byRow.has(row.id)) byRow.set(row.id, { row, reminders: [] });
  // a reminder repeats the latest question its work asked before it
  const out = [...new Set([...asks.values(), ...byRow.values()])];
  for (const message of messages) {
    const request = message.inputRequest;
    if (!request?.reminder) continue;
    let base: Message | undefined;
    for (const row of rows) if (row.inputRequest!.threadId === request.threadId && row.at <= message.at && (!base || row.at >= base.at)) base = row;
    if (base) byRow.get(base.id)!.reminders.push(message);
    else out.push({ row: message, reminders: [] });
  }
  return out;
}

const rowOpen = (row: Message | undefined): boolean => Boolean(row?.inputRequest && !row.inputRequest.answered && !row.inputRequest.expired);
const cardOpen = (card: Message | undefined): boolean => Boolean(card?.attention && !card.attention.handledAt);

/** The input request rows of a transcript that the card of the same ask
 * already draws (#3438: one rendering per request). A hand-off's question
 * reaches the person's conversation twice, as the relayed card and as the
 * parked work's input request: the card stays, the input request row and
 * its reminders go. Only the card of that same ask hides them: a card the
 * person marked handled leaves a still open input request drawn, and a card
 * of an earlier ask, or one that is not a question, hides nothing. */
export function inputRequestsDrawnElsewhere(messages: readonly Message[]): Set<string> {
  const out = new Set<string>();
  for (const ask of askOf(messages)) {
    if (!ask.card || !ask.row) continue;
    if (!cardOpen(ask.card) && rowOpen(ask.row)) continue;
    out.add(ask.row.id);
    for (const reminder of ask.reminders) out.add(reminder.id);
  }
  return out;
}

/** What the pinned card over the composer holds (#3214, #3543): the
 * server's own items of what waits on the person (GET
 * /api/approvals?waiting=1, shared/waiting-items.ts), the same list Today and
 * the connector read, each drawn with the conversation's card for its kind.
 * `item` is the server's item; `threadId` is set when it sits in another
 * thread than the conversation on screen (an earlier topic, a parallel
 * task), where its answer and "See in the conversation" go. An item of a
 * kind this app does not know, or whose message it was not given, is
 * `other`: its text, and its conversation opens. */
export type PinnedItem =
  | { kind: "approval"; key: string; at: number; item: ServedWaitingItem; pending: Pending; threadId?: string }
  | { kind: "question"; key: string; at: number; item: ServedWaitingItem; message: Message; threadId?: string }
  | { kind: "request"; key: string; at: number; item: ServedWaitingItem; message: Message; card: PersonAttentionCard; threadId?: string }
  | { kind: "offer"; key: string; at: number; item: ServedWaitingItem; message: Message; threadId?: string }
  | { kind: "other"; key: string; at: number; item: ServedWaitingItem; threadId?: string };

/** The pinned question that accepts words typed into the composer. */
export function pinnedFreeTextQuestion(item: PinnedItem | undefined) {
  if (item?.kind !== "question") return null;
  const card = item.message.card;
  const questions = card?.questionRequest?.questions;
  if (!card?.requestId || card.pageTargetChoice || questions?.length !== 1 || questions[0]?.custom === false) return null;
  return { requestId: card.requestId, questions, threadId: item.threadId };
}

/** A question from an earlier topic receives its answer in that topic. */
export function pinnedQuestionAnswer(item: PinnedItem | undefined, text: string): { requestId: string; answer: string; threadId?: string } | null {
  const question = pinnedFreeTextQuestion(item);
  const typed = text.trim();
  if (!question || !typed) return null;
  const { requestId, questions, threadId } = question;
  const answer = formatQuestionAnswers(questions, [[typed]]);
  if (!answer) return null;
  return threadId ? { requestId, answer, threadId } : { requestId, answer };
}

/** #9817: the open requests of a transcript: attention cards the person has
 * not handled and input request rows still open, each ask counted once (the
 * card that draws a parked work's question counts, its row does not), and
 * reminders never count. The direct "done" gesture on a request card is
 * offered only when this list holds exactly one. */
export function openRequestMessages(messages: readonly Message[]): Message[] {
  const drawn = inputRequestsDrawnElsewhere(messages);
  return messages.filter((message) => {
    if (drawn.has(message.id)) return false;
    if (message.attention) return !message.attention.handledAt;
    if (message.inputRequest) return !message.inputRequest.reminder && !message.inputRequest.answered && !message.inputRequest.expired;
    return false;
  });
}
