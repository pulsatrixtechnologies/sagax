// [D-20261211-016] A card appears only when a bot really asks. Until 0.8.201
// the server also made question cards itself out of sentences of a bot's
// reply (word patterns over a teammate's exchange: "403", "permission", "to
// confirm", "left for you"), after a turn and again at start. That raising is
// gone (server/turns/peer-outcome-relay.ts); this closes, at start, the cards
// it left open, with the reason on the closed card.
//
// What marks such a card (its origin, never its words):
// - a keyed card of the peer scope (server/turns/person-item-cards.ts) whose
//   conversation holds an outcome the server marked `fallback` ("the server
//   raised the items itself from the bot's words", shared/peer-outcome.ts)
//   that lists the card's key with the card's own question. A card a bot
//   raised itself, an item a bot tagged for the person ([HUMAN]) and a
//   routine's item card are in no such outcome, or carry other words under
//   the same key (a tagged item that replaced it in place): they stay open;
// - a "needs you" card the same raising wrote for the items no keyed card
//   could carry: its source is `peer-outcome:<message>`, which nothing else
//   writes.
import type { PeerOutcome } from "../../shared/peer-outcome.ts";
import type { PersonAttentionCard } from "../../shared/person-attention.ts";
import { PEER_ITEM_SCOPE, personItemKeyPrefix, personItemPlainText } from "./person-item-cards.ts";

/** The source of the "needs you" card the removed raising wrote. */
export const COMPOSED_ATTENTION_SOURCE = "peer-outcome:";

/** The one line the closed card shows, in the person's language. */
export const COMPOSED_CARD_CLOSED = {
  en: "Closed: no bot asked this question.",
  fr: "Fermée : aucun bot n'a posé cette question.",
} as const;

export interface ComposedCardCleanupDeps {
  /** Every pending keyed card (the ask_choice key index), with the
   * conversation it sits in and its question. */
  pendingKeyed(): readonly { key: string; threadId: string; messageId: string; question: string }[];
  /** The rows that may still wait on someone (the store's own index of what
   * is open): the open "needs you" cards are among them. */
  openRows(): readonly { threadId: string; message: { id: string; attention?: PersonAttentionCard } }[];
  /** The rows of one conversation. Read only for a conversation that holds
   * a pending card of the peer scope. */
  messages(threadId: string): readonly { peerOutcome?: PeerOutcome }[];
  /** Close one pending keyed card with `reason`, the way a keyed card is
   * retired (its question request ends with it). */
  retire(threadId: string, messageId: string, reason: string): void;
  /** Mark one "needs you" card closed. */
  closeAttention(threadId: string, messageId: string, attention: PersonAttentionCard): void;
  /** The language of the person of this conversation. */
  language(threadId: string): "fr" | "en";
  now?(): number;
}

/** The lines of a question, as the item card path compares them. */
function plainLines(text: string): string[] {
  return text.split(/\r?\n/).map((line) => personItemPlainText(line)).filter(Boolean);
}

/** The questions the server composed in one conversation, by key. */
function composedIn(rows: readonly { peerOutcome?: PeerOutcome }[]): Map<string, string[][]> {
  const out = new Map<string, string[][]>();
  for (const row of rows) {
    const outcome = row.peerOutcome;
    if (outcome?.fallback !== true) continue;
    for (const item of outcome.items) {
      if (item.kind === "tell" || item.onCard) continue;
      const lines = plainLines(item.text);
      if (lines.length) out.set(item.key, [...(out.get(item.key) ?? []), lines]);
    }
  }
  return out;
}

/** Close the cards the server composed from a bot's words and left open.
 * How many keyed cards and "needs you" cards it closed. */
export function closeServerComposedCards(deps: ComposedCardCleanupDeps): { cards: number; attention: number } {
  const closed = { cards: 0, attention: 0 };
  const prefix = personItemKeyPrefix(PEER_ITEM_SCOPE);
  const byThread = new Map<string, Array<{ key: string; messageId: string; question: string }>>();
  for (const card of deps.pendingKeyed()) {
    if (!card.key.startsWith(prefix)) continue;
    byThread.set(card.threadId, [...(byThread.get(card.threadId) ?? []), card]);
  }
  for (const [threadId, cards] of byThread) {
    const composed = composedIn(deps.messages(threadId));
    if (!composed.size) continue;
    for (const card of cards) {
      // the card still asks what the server composed under that key: a
      // tagged item that took the key (the same ticket) has other words
      const asked = new Set(plainLines(card.question));
      if (!composed.get(card.key)?.some((lines) => lines.every((line) => asked.has(line)))) continue;
      deps.retire(threadId, card.messageId, COMPOSED_CARD_CLOSED[deps.language(threadId)]);
      closed.cards += 1;
    }
  }
  const now = deps.now?.() ?? Date.now();
  for (const { threadId, message } of deps.openRows()) {
    const attention = message.attention;
    if (!attention || attention.handledAt || !attention.sourceMessageId.startsWith(COMPOSED_ATTENTION_SOURCE)) continue;
    deps.closeAttention(threadId, message.id, { ...attention, handledAt: now, closed: "expired" });
    closed.attention += 1;
  }
  return closed;
}
