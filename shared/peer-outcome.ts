// #4238: what a bot turn the person did not start (a teammate's request, a
// wake, a hand-off) concluded for the person.
//
// Production, 2026-11-13: a team bot sent the person's main bot a sweep of
// their day (time not logged, two slots booked on top of each other, ticket
// bodies refused for lack of a permission). The main bot checked it and
// answered the team bot in their side exchange ("nothing written; the real
// knot is these two overlapping slots; it stays on the day's list"), and
// that was the end: the person's chat showed "Asked by <bot> · 3 requests",
// nothing asked, nothing told, no card. Several points could only be
// settled by the person.
//
// The rule: every such turn ends with a declared outcome for the person,
// taken by the server, not left to the bot's prose:
// - nothing for the person;
// - told: something they should know (ask_choice tell, no answer needed);
// - asked: items that need them, each a keyed question card (ask_choice
//   with a key), raised in their own conversation with the bot.
// [D-20261211-016] A card appears only when a bot really asks: its ask tool
// (ask_choice with a key), an item it tags for the person ([HUMAN], read by
// shared/person-attention.ts) or the runtime's question marker. The server
// reads no meaning into the sentences of a bot's reply: it does not ask the
// bot to raise what its words seem to say, and it raises nothing from them.
// (Until 0.8.201 it did both, by word patterns: one reply about one refused
// engine access became three question cards.)
//
// This file holds the shapes and the outcome's words; the relay is
// server/turns/peer-outcome-relay.ts.

/** What a turn concluded for the person. */
export type PeerOutcomeKind = "nothing" | "told" | "asked";

/** One item of an outcome: a keyed card in the person's conversation
 * (`ask`) or a fact the person should know (`tell`, no card). `fix` is only
 * on rows written before [D-20261211-016], when the server labelled an item
 * from its words; nothing writes it now. */
export interface PeerOutcomeItem {
  key: string;
  kind: "ask" | "fix" | "tell";
  /** The question or the fact, as the person reads it. */
  text: string;
  /** The card's row in the person's conversation (ask, fix). */
  messageId?: string;
  /** The same key's card was already there (replaced in place, or left as
   * it was): nothing new. */
  replaced?: true;
  /** The person already answered or put away this item's card: their
   * answer stands. */
  answered?: true;
  /** Carried on the attention card (`messageId`), which no keyed card
   * could carry. */
  onCard?: true;
}

/** What the server records on the rows that tell it (WireMessage.peerOutcome):
 * the "Asked by" receipt of the request, the one line in the person's
 * conversation, and the bot's last row of the exchange. */
export interface PeerOutcome {
  kind: PeerOutcomeKind;
  items: PeerOutcomeItem[];
  /** The exchange the turn ran in. */
  threadId: string;
  /** The bot that asked (a teammate), when one did. */
  from?: { botId: string; name: string };
  /** The line in the person's conversation (the synthesized row). */
  line?: true;
  /** Only on rows written before [D-20261211-016]: raised by the start-up
   * back-fill of older exchanges. Nothing writes it now. */
  backfill?: true;
  /** Only on rows written before [D-20261211-016]: the server raised the
   * items itself from the bot's words. Nothing writes it now; the start-up
   * cleanup reads it to close those cards
   * (server/turns/composed-card-cleanup.ts). */
  fallback?: true;
  at: number;
}

/** The one synthesized line of an outcome in the person's conversation (the
 * app draws it from `peerOutcome`; this is its stored text, which an app
 * that does not know `peerOutcome` shows), in the person's language. */
export function peerOutcomeLineText(outcome: Pick<PeerOutcome, "items" | "from">, botName: string, language: "fr" | "en" = "en"): string {
  const who = outcome.from?.name || botName;
  const asks = outcome.items.filter((item) => item.kind !== "tell" && !item.answered).length;
  const tells = outcome.items.length - asks;
  const fr = language === "fr";
  const parts = [
    ...(asks ? [fr ? `${asks} ${asks === 1 ? "chose a" : "choses ont"} besoin de toi` : `${asks} ${asks === 1 ? "thing needs" : "things need"} you`] : []),
    ...(tells ? [fr ? `${tells} ${tells === 1 ? "chose" : "choses"} à savoir` : `${tells} ${tells === 1 ? "thing" : "things"} to know`] : []),
  ];
  const said = parts.length ? parts.join(", ") : fr ? "rien pour toi" : "nothing for you";
  return fr ? `${who} : ${said}` : `${who}: ${said}`;
}

/** The outcome's kind from its items. */
export function peerOutcomeKind(items: readonly Pick<PeerOutcomeItem, "kind">[]): PeerOutcomeKind {
  if (items.some((item) => item.kind !== "tell")) return "asked";
  return items.length ? "told" : "nothing";
}
