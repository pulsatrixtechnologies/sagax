// @ts-nocheck
/** botmailConfined: whether a conversation's turns run confined (no shell, no hand-off, no saved secret).
 *
 * THE RULE, the only place it is written (every site that asks reads it here):
 * a conversation is confined while a run a confined trigger started (an email, a phone message) is at work or
 * waiting on it, or while a card drawn or rewritten there meanwhile still waits for its answer.
 *
 * It follows no turn: it reads what is saved (the runs listed on the conversation, the mark on its cards), so it
 * answers the same after the server starts again. Whatever it cannot read answers confined. The person lifts it
 * by answering or cancelling the card; a run lifts it by ending. */
import { liveCardKind } from "../../shared/live-approval.ts";
import { botmailRunConfined } from "../mail/bot-inbound-mail.ts";
export type Host = Record<string, any>;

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
function confined(threadId: string, besides?: { id: string } | null): boolean {
  const host = getHost();
  try {
    return host.routines.activeRunsForThread(threadId).some((run) => run.id !== besides?.id && runConfined(host, run, threadId))
      || host.store.messagesFor(threadId).some((message) => message.kind === "options" && message.card?.confinedTurn === true && liveCardKind(message.card) !== null);
  } catch {
    return true;
  }
}

function botmailConfined(threadId: string): boolean {
  return confined(threadId);
}
botmailConfined.besides = confined;

/** The mark of the rule, set by the store on every message it writes (Store.confinedCardMark): a card written or
 * rewritten (`before`: the card it replaces) while its conversation is confined is the card of a confined turn. It
 * stays one whoever rewrites it: the card it replaces still waits then, so the conversation is still confined. */
botmailConfined.mark = <T extends { kind?: string; card?: any }>(threadId: string, message: T, before?: any): T => {
  const card = message.kind === "options" ? message.card : undefined;
  if (!card || card === before || card.confinedTurn === true || liveCardKind(card) === null || !confined(threadId)) return message;
  return { ...message, card: { ...card, confinedTurn: true } };
};
  return botmailConfined;
}
