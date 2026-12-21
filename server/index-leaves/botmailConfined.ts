// @ts-nocheck
/** botmailConfined: whether a conversation's turns run confined (no shell, no hand-off, no saved secret).
 *
 * THE RULE, the only place it is written (every site that asks reads it here). A conversation is confined:
 * - while a run a confined trigger started (an email, a phone message) is at work or waiting on it;
 * - while a card drawn or rewritten there meanwhile still waits for its answer;
 * - from the answer to such a card until a new line (the person's, or a new request) follows a reply the bot wrote
 *   after that answer: the turn that answers the card, and what goes on from it, reads the email it was drawn beside,
 *   whatever became of the run that drew it, a card that held no run included.
 *
 * It follows no turn and keeps nothing in memory: it reads what is saved (the runs listed on the conversation, its
 * lines, the mark on its cards), so it answers the same after the server starts again, however late the answer
 * comes. Whatever it cannot read answers confined. `turn`: the options of a turn being prepared, whose own line is
 * not written yet (start-turn-prepare-validate.ts asks before start-turn-prepare-admit.ts writes it). */
import { liveCardKind } from "../../shared/live-approval.ts";
import { botmailRunConfined } from "../mail/bot-inbound-mail.ts";
export type Host = Record<string, any>;

const markedCard = (message: any): boolean => message.kind === "options" && message.card?.confinedTurn === true;
const instant = (at: unknown): number => (typeof at === "number" && !Number.isNaN(at) ? at : Infinity);

/** The line a turn being prepared writes once admitted (start-turn-prepare-admit.ts), else null: a warm-up, a
 * continuation, an edit and a line already written (a drained queue) write none of their own. */
function lineOf(turn: any): { role: "user"; at: number; replyToId?: string; continuesRun?: true } | null {
  if (!turn || turn.warmOnly || turn.cardContinuation || turn.userMessage || turn.editedMessageId) return null;
  return { role: "user", at: Infinity, replyToId: turn.replyTo?.id, ...(turn.continuesRun ? { continuesRun: true as const } : {}) };
}

/** From the newest answer to a card of a confined turn (the moment the card took it, or the line that carries it)
 * until a new request follows a reply the bot wrote after it: a line that answers no such card, and is not the
 * prompt of one more turn the routine queue gives a run (Message.continuesRun), which goes on with the turn before. */
function answersConfinedCard(messages: any[], line: any): boolean {
  const marked = new Set<string>();
  let from = -Infinity;
  for (const message of messages) {
    if (!markedCard(message)) continue;
    marked.add(message.id);
    if (message.card.confinedAnsweredAt !== undefined) from = Math.max(from, instant(message.card.confinedAnsweredAt));
  }
  const lines = line ? [...messages, line] : messages;
  for (const message of lines) if (message.role === "user" && marked.has(message.replyToId)) from = Math.max(from, instant(message.at));
  if (from === -Infinity) return false;
  let replied = false;
  for (const message of lines) {
    if (!(instant(message.at) > from)) continue;
    if (message.role !== "user") replied = true;
    else if (replied && message.continuesRun !== true) return false;
  }
  return true;
}

export function createBotmailConfined(getHost: () => Host): any {
/** One run, by itself: its trigger confines it, unless the owner's own grant for THIS run lifts it at Full. */
function runConfined(host: Host, run: any, threadId: string): boolean {
  // 2026-10-30: a proactive wake an email started is confined the same way
  if (run.proactive?.confined) return true;
  const bot = host.botForThread(run.botId, threadId);
  const authorizedFull = Boolean(bot && host.approvalModeFor(bot) === "full" && !host.orgDeniesFull(bot)
    && host.supportsApprovalMode(bot.modelSelection, "full") && host.routineOwnerAuthorizationFor(bot, threadId, run)?.runId === run.id);
  return botmailRunConfined(run, (id) => host.webhooks.list().find((hook) => hook.id === id) ?? null, authorizedFull);
}

/** The rule. `besides`: leave this run out (what confines the conversation apart from it). */
function confined(threadId: string, besides?: { id: string } | null, turn?: any): boolean {
  const host = getHost();
  try {
    if (host.routines.activeRunsForThread(threadId).some((run) => run.id !== besides?.id && runConfined(host, run, threadId))) return true;
    const messages = host.store.messagesFor(threadId);
    return messages.some((message) => markedCard(message) && liveCardKind(message.card) !== null) || answersConfinedCard(messages, lineOf(turn));
  } catch {
    return true;
  }
}

function botmailConfined(threadId: string, turn?: any): boolean {
  return confined(threadId, null, turn);
}
botmailConfined.besides = confined;

/** The mark of the rule, set by the store on every message it writes (Store.confinedCardMark): a card written or
 * rewritten (`before`: the card it replaces) while its conversation is confined is the card of a confined turn, and
 * the store keeps it one whatever rewrites it, answered or not. The moment it takes an answer (a close is none) is
 * written beside the mark, for the turn that answers it; an answer taken back (its turn could not start) drops it. */
botmailConfined.mark = <T extends { kind?: string; card?: any }>(threadId: string, message: T, before?: any): T => {
  const card = message.kind === "options" ? message.card : undefined;
  if (!card) return message;
  if (before?.confinedTurn !== true && card.confinedTurn !== true && (card === before || liveCardKind(card) === null || !confined(threadId))) return message;
  const answeredNow = !before?.answered && Boolean(card.answered) && !card.dismissed && !card.expired;
  const answeredAt = answeredNow ? Date.now() : card.answered ? card.confinedAnsweredAt ?? before?.confinedAnsweredAt : undefined;
  if (card.confinedTurn === true && answeredAt === card.confinedAnsweredAt) return message;
  const { confinedAnsweredAt: _taken, ...rest } = card;
  return { ...message, card: { ...rest, confinedTurn: true, ...(answeredAt !== undefined ? { confinedAnsweredAt: answeredAt } : {}) } };
};
  return botmailConfined;
}
