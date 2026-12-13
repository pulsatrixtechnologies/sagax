// #4238: a bot turn the person did not start ends with a declared outcome
// for the person (shared/peer-outcome.ts).
//
// Here: a turn in a thread another bot opened (a teammate's request, a
// hand-off). Its exchange stays between the two bots (#3503); what it
// concluded for the person does not. A routine run and a wake report through
// their run card (syncRoutineRunToSource), an AI client reads its own
// conversation: neither is settled here.
//
// At the end of such a turn:
// - the items the bot raised during it (an ask_choice with a key, which the
//   server draws in the person's own conversation with the bot, and a tell)
//   are its outcome;
// - [D-20261211-016] when it raised none, there is none: the server reads no
//   meaning into the sentences of the bot's reply. It does not ask the bot to
//   raise what its words seem to say, and it raises no card from them (until
//   0.8.201 it did both, by word patterns, and one reply about one refused
//   engine access became three question cards). A card appears only when a
//   bot really asks; the cards raised that way before close at start
//   (server/turns/composed-card-cleanup.ts);
// - the outcome is written on the request's "Asked by" receipt (the line
//   opens what each request concluded) and on the bot's last row of the
//   exchange;
// - the items tagged for the person ([HUMAN]) that the person-attention
//   relay carried (keyed cards under the peer scope, and what no card could
//   carry on its attention card) are this outcome's items, recorded here
//   once, never raised a second time;
// - one synthesized line in the person's conversation names the teammate
//   and what needs them, never the bot-to-bot text. It rings nothing: each
//   card rings as a question does, once (an attention card already says its
//   items: no line then). A turn with nothing for the person writes nothing
//   and rings nothing. A person who set these cards to never gets none.

import { peerOutcomeKind, peerOutcomeLineText, type PeerOutcome, type PeerOutcomeItem } from "../../shared/peer-outcome.ts";
import { PEER_ITEM_SCOPE, personItemKey } from "./person-item-cards.ts";
import { ownTurnWords, RELAY_RECENT_ROWS, type AttentionBot, type AttentionRelayDeps, type AttentionTurn, type PeerCarried } from "./person-attention-relay.ts";

/** Items the bot raised during its turns in an exchange, until the turn's
 * end takes them. In memory: a turn lives in one process. */
export class PeerOutcomeLedger {
  private readonly byThread = new Map<string, PeerOutcomeItem[]>();

  record(threadId: string, item: PeerOutcomeItem): void {
    const items = (this.byThread.get(threadId) ?? []).filter((entry) => entry.key !== item.key);
    items.push(item);
    this.byThread.set(threadId, items);
  }

  take(threadId: string): PeerOutcomeItem[] {
    const items = this.byThread.get(threadId) ?? [];
    this.byThread.delete(threadId);
    return items;
  }
}

export interface PeerOutcomeDeps<B extends AttentionBot> extends Pick<AttentionRelayDeps<B>,
  "task" | "messages" | "append" | "patch" | "markUnread" | "conversation" | "agentConversation" | "routineRun" | "relayVia" | "recent" | "feedback" | "now"> {
  /** What the bot raised during its turns in `threadId` (taken: cleared). */
  takeRecorded(threadId: string): PeerOutcomeItem[];
  /** The person's language in their conversation `target` with the bot. */
  language(bot: B, target: string): "fr" | "en";
  /** The state of the peer item `key` in the bot's conversations with the
   * person of `target`: a card still pending, or one the person answered or
   * put away. Null: none. */
  itemState(bot: B, target: string, key: string): "pending" | "answered" | null;
  log?(line: string): void;
}

export type PeerOutcomeResult =
  | { settled: PeerOutcome["kind"]; outcome: PeerOutcome; line: boolean }
  | { settled: "none"; reason: "failed" | "no-task" | "confidential" | "agent" | "not-peer" | "run-reports" | "no-conversation" | "own-conversation" | "muted" };

/** The teammate that opened the exchange, when another bot did. */
function openerOf(task: { openedBy?: { botId?: string; name?: unknown } } | undefined, botId: string): PeerOutcome["from"] {
  const opener = task?.openedBy;
  return opener?.botId && opener.botId !== botId && typeof opener.name === "string" && opener.name.trim()
    ? { botId: opener.botId, name: opener.name.trim() } : undefined;
}

/** What the person-attention relay carried of this turn, as outcome items:
 * its keyed cards (a card already there is nothing new; one the person
 * answered says so) and the items left on its attention card. */
function carriedItems<B extends AttentionBot>(bot: B, target: string, carried: PeerCarried, deps: Pick<PeerOutcomeDeps<B>, "itemState">): PeerOutcomeItem[] {
  const items: PeerOutcomeItem[] = carried.keyed.map((one) => ({
    key: one.key, kind: "ask", text: one.text,
    ...(one.state === "raised" ? {} : { replaced: true as const }),
    ...(one.state === "kept" && deps.itemState(bot, target, one.key) === "answered" ? { answered: true as const } : {}),
  }));
  for (const item of carried.card?.items ?? []) {
    items.push({ key: personItemKey(PEER_ITEM_SCOPE, item), kind: "ask", text: item.text, onCard: true, ...(carried.card?.messageId ? { messageId: carried.card.messageId } : {}) });
  }
  return items;
}

/** Settle one finished turn. `carried`: what the person-attention relay
 * already carried of this turn to the person (its cards are this outcome's
 * items, recorded here once: no second card, no second record). `muted`:
 * the person set these cards to never: nothing is raised. */
export function settlePeerOutcome<B extends AttentionBot>(
  input: AttentionTurn<B> & { carried?: PeerCarried; muted?: boolean },
  deps: PeerOutcomeDeps<B>,
): PeerOutcomeResult {
  const { bot, threadId } = input;
  if (!input.ok || input.stopped || bot.hidden) {
    deps.takeRecorded(threadId);
    return { settled: "none", reason: "failed" };
  }
  const task = deps.task(bot.id, threadId);
  if (!task) return { settled: "none", reason: "no-task" };
  if (task.confidential === true) return { settled: "none", reason: "confidential" };
  if (deps.agentConversation(bot.id, threadId)) return { settled: "none", reason: "agent" };
  if (deps.relayVia?.(bot.id, threadId) !== "teammate") return { settled: "none", reason: "not-peer" };
  if (input.runTurn || deps.routineRun(threadId)) return { settled: "none", reason: "run-reports" };
  const target = deps.conversation(bot, threadId);
  if (!target) return { settled: "none", reason: "no-conversation" };
  if (target === threadId) return { settled: "none", reason: "own-conversation" };
  // #2694: the person set these cards to never: no outcome is written that
  // was not delivered
  if (input.muted || deps.feedback?.(bot.id, "attention") === "muted") {
    deps.takeRecorded(threadId);
    return { settled: "none", reason: "muted" };
  }
  const now = deps.now?.() ?? Date.now();
  const words = ownTurnWords(deps.messages(threadId), input.turnId);
  const items = deps.takeRecorded(threadId);
  if (input.carried) {
    const known = new Set(items.map((item) => item.key));
    items.push(...carriedItems(bot, target, input.carried, deps).filter((item) => !known.has(item.key)));
  }
  const language = deps.language(bot, target);
  const from = openerOf(task as { openedBy?: { botId?: string; name?: unknown } }, bot.id);
  // [D-20261211-016] the items are the ones the bot raised itself: nothing
  // is read from the sentences of its reply
  const outcome: PeerOutcome = {
    kind: peerOutcomeKind(items),
    items,
    threadId,
    ...(from ? { from } : {}),
    at: now,
  };
  // the request's "Asked by" receipt in the person's conversation
  const recent = deps.recent?.(target, RELAY_RECENT_ROWS * 4) ?? deps.messages(target);
  const receipt = recent.findLast((message) => message.threadRef?.threadId === threadId && message.tool && !message.peerOutcome?.line);
  if (receipt) deps.patch(target, receipt.id, { peerOutcome: outcome });
  // the exchange's own last row: settled
  if (words.last) deps.patch(threadId, words.last.id, { peerOutcome: outcome });
  // the attention card already says its items and rings: no second line
  const fresh = items.filter((item) => !item.replaced);
  if (!fresh.length || input.carried?.card) {
    deps.log?.(`[peer-outcome] thread=${threadId.slice(0, 8)} bot=${bot.id.slice(0, 8)} outcome=${outcome.kind} items=${items.length} new=0`);
    return { settled: outcome.kind, outcome, line: false };
  }
  const line: PeerOutcome = { ...outcome, items: fresh, line: true };
  deps.append(target, {
    role: "bot", kind: "text", text: peerOutcomeLineText(line, bot.name, language), peerOutcome: line,
    threadRef: { botId: bot.id, threadId, title: task.title ?? "" },
  });
  // the conversation shows it unread when something needs the person; the
  // cards ring as questions do, so the line rings nothing more
  if (fresh.some((item) => item.kind !== "tell")) deps.markUnread(bot.id, target);
  deps.log?.(`[peer-outcome] thread=${threadId.slice(0, 8)} bot=${bot.id.slice(0, 8)} outcome=${outcome.kind} items=${items.length} new=${fresh.length}`);
  return { settled: outcome.kind, outcome, line: true };
}
