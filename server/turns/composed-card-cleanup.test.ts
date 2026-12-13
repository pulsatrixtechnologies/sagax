// [D-20261211-016] At start, the cards the server had composed from a bot's
// words close with a reason; a card a bot raised itself never does.
import { describe, expect, it } from "vitest";

import type { PeerOutcome } from "../../shared/peer-outcome.ts";
import type { PersonAttentionCard } from "../../shared/person-attention.ts";
import { closeServerComposedCards, COMPOSED_CARD_CLOSED, type ComposedCardCleanupDeps } from "./composed-card-cleanup.ts";
import { PEER_ITEM_SCOPE, personItemKey, personItemKeyPrefix } from "./person-item-cards.ts";

interface Row {
  id: string;
  kind: string;
  card?: { subtitle: string; askKey?: string; answered?: string; expired?: true; answerNote?: string };
  attention?: PersonAttentionCard;
  peerOutcome?: PeerOutcome;
}

const PEER = personItemKeyPrefix(PEER_ITEM_SCOPE);

/** The three questions the server made on 0.8.201 out of ONE reply of a bot
 * about one cause, as shared/peer-outcome.ts worded them then. */
const COMPOSED = [
  "Atlas a été bloqué faute de permission ou de connexion : Scout n'a pas pu rouler : 403, accès refusé. Peux-tu l'accorder ?",
  "Atlas a été bloqué faute de permission ou de connexion : J'ai vérifié l'horaire moi-même, permission refusée ailleurs. Peux-tu l'accorder ?",
  "Atlas a été bloqué faute de permission ou de connexion : Il reste à connecter une clé, accès refusé sinon. Peux-tu l'accorder ?",
];
const composedKey = (text: string) => personItemKey(PEER_ITEM_SCOPE, { text });

function fixture() {
  const threads = new Map<string, Row[]>();
  const card = (id: string, subtitle: string, askKey: string, patch: Partial<NonNullable<Row["card"]>> = {}): Row => ({ id, kind: "options", card: { subtitle, askKey, ...patch } });
  const attention = (id: string, sourceMessageId: string, patch: Partial<PersonAttentionCard> = {}): Row => ({
    id, kind: "text",
    attention: { kind: "human", items: [{ text: "Something for you." }], botId: "bot-main", botName: "Atlas", threadId: "work", sourceMessageId, ...patch },
  });
  const outcome = (items: PeerOutcome["items"], patch: Partial<PeerOutcome> = {}): PeerOutcome => ({ kind: "asked", items, threadId: "work", at: 1, ...patch });
  // the person's conversation with the bot (French)
  threads.set("main", [
    // the three cards the server composed, and the line that says so
    card("c1", COMPOSED[0]!, composedKey(COMPOSED[0]!)),
    card("c2", COMPOSED[1]!, composedKey(COMPOSED[1]!)),
    card("c3", COMPOSED[2]!, composedKey(COMPOSED[2]!)),
    { id: "line", kind: "text", peerOutcome: outcome(COMPOSED.map((text) => ({ key: composedKey(text), kind: "fix", text })), { fallback: true, line: true }) },
    // one the person already answered: their answer stands
    card("c-answered", "Atlas t'a laissé ce point : fermer le billet. C'est réglé ?", composedKey("Atlas t'a laissé ce point : fermer le billet. C'est réglé ?"), { answered: "Fait" }),
    // a bot's own ask (its ask_choice key), recorded in an outcome the server did not compose
    card("own", "Scout a perdu son accès : connecter une clé, ou le déplacer ?", "scout-engine"),
    { id: "own-line", kind: "text", peerOutcome: outcome([{ key: "scout-engine", kind: "ask", text: "Scout a perdu son accès : connecter une clé, ou le déplacer ?" }], { line: true }) },
    // an item a bot tagged for the person ([HUMAN]), under the same peer scope
    card("tagged", "Approuver la soumission de l'imprimante.", `${PEER}htagged`),
    { id: "tagged-receipt", kind: "activity", peerOutcome: outcome([{ key: `${PEER}htagged`, kind: "ask", text: "Approuver la soumission de l'imprimante." }]) },
    // a ticket's key the server composed once, since taken by a tagged item: other words now
    card("ticket", "Fermer le billet 4821 après le rappel du client.", `${PEER}t4821`),
    { id: "ticket-line", kind: "text", peerOutcome: outcome([{ key: `${PEER}t4821`, kind: "ask", text: "Atlas t'a laissé ce point : billet 4821 en attente. C'est réglé ?" }], { fallback: true, backfill: true, line: true }) },
    // the "needs you" card the same raising wrote for what no keyed card carried, and a bot's own
    attention("att-composed", "peer-outcome:m12"),
    attention("att-own", "m44"),
    attention("att-done", "peer-outcome:m09", { handledAt: 5 }),
  ]);
  // another conversation (English): a routine's item card and no composed outcome
  threads.set("other", [
    card("routine", "Renew the certificate.", "item:routine-7:hrenew"),
    card("peer-own", "Pick the slot.", `${PEER}hslot`),
  ]);
  const retired: Array<{ threadId: string; messageId: string; reason: string }> = [];
  const read: string[] = [];
  const pending = (row: Row) => row.kind === "options" && Boolean(row.card?.askKey) && !row.card!.answered && !row.card!.expired;
  const deps: ComposedCardCleanupDeps = {
    pendingKeyed: () => [...threads].flatMap(([threadId, rows]) => rows.filter(pending).map((row) => ({ key: row.card!.askKey!, threadId, messageId: row.id, question: row.card!.subtitle }))),
    openRows: () => [...threads].flatMap(([threadId, rows]) => rows.filter((row) => row.attention && !row.attention.handledAt).map((message) => ({ threadId, message }))),
    messages: (threadId) => { read.push(threadId); return threads.get(threadId) ?? []; },
    retire: (threadId, messageId, reason) => {
      retired.push({ threadId, messageId, reason });
      const row = threads.get(threadId)!.find((one) => one.id === messageId)!;
      row.card = { ...row.card!, expired: true, answerNote: reason };
    },
    closeAttention: (threadId, messageId, card) => { threads.get(threadId)!.find((one) => one.id === messageId)!.attention = card; },
    language: (threadId) => (threadId === "main" ? "fr" : "en"),
    now: () => 1_000,
  };
  const row = (threadId: string, id: string) => threads.get(threadId)!.find((one) => one.id === id)!;
  return { deps, threads, retired, read, row };
}

describe("closeServerComposedCards (D-20261211-016)", () => {
  it("closes the three cards the server composed, with the reason in the person's language, and the 'needs you' card it wrote", () => {
    const f = fixture();
    expect(closeServerComposedCards(f.deps)).toEqual({ cards: 3, attention: 1 });
    expect(f.retired).toEqual(["c1", "c2", "c3"].map((messageId) => ({ threadId: "main", messageId, reason: "Fermée : aucun bot n'a posé cette question." })));
    expect(COMPOSED_CARD_CLOSED.en).toBe("Closed: no bot asked this question.");
    expect(f.row("main", "att-composed").attention).toMatchObject({ handledAt: 1_000, closed: "expired" });
  });

  it("closes only server-composed cards: a bot's own ask, a tagged item, a key a tagged item took, a routine's item and an answered card stay as they are", () => {
    const f = fixture();
    closeServerComposedCards(f.deps);
    for (const [threadId, id] of [["main", "own"], ["main", "tagged"], ["main", "ticket"], ["other", "routine"], ["other", "peer-own"]] as const) {
      expect(f.row(threadId, id).card?.expired).toBeUndefined();
      expect(f.row(threadId, id).card?.answerNote).toBeUndefined();
    }
    // the person's answer stands, untouched
    expect(f.row("main", "c-answered").card).toMatchObject({ answered: "Fait" });
    expect(f.row("main", "c-answered").card?.answerNote).toBeUndefined();
    // a bot's own "needs you" card stays open; one already handled is not touched again
    expect(f.row("main", "att-own").attention?.handledAt).toBeUndefined();
    expect(f.row("main", "att-done").attention).toMatchObject({ handledAt: 5 });
    expect(f.row("main", "att-done").attention?.closed).toBeUndefined();
  });

  it("raises nothing and is done once: a second start closes nothing, and no row is added", () => {
    const f = fixture();
    const rows = [...f.threads.values()].reduce((count, list) => count + list.length, 0);
    closeServerComposedCards(f.deps);
    expect(closeServerComposedCards(f.deps)).toEqual({ cards: 0, attention: 0 });
    expect([...f.threads.values()].reduce((count, list) => count + list.length, 0)).toBe(rows);
  });

  it("reads only the conversations that hold a pending card of the peer scope", () => {
    const f = fixture();
    f.threads.set("quiet", [{ id: "x", kind: "options", card: { subtitle: "Renew?", askKey: "item:routine-9:hx" } }]);
    closeServerComposedCards(f.deps);
    expect(new Set(f.read)).toEqual(new Set(["main", "other"]));
  });
});
