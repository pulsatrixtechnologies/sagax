// #4238: a teammate's request ends with its outcome for the person: the
// items the bot raised itself (keyed cards in the person's own conversation
// with the bot), one synthesized line, the outcome on the "Asked by" receipt.
// [D-20261211-016] A card appears only when a bot really asks: the server
// makes none out of the sentences of the bot's reply, after a turn or at
// start.
import { describe, expect, it } from "vitest";

import type { WireMessage, WireTask } from "../../shared/wire.ts";
import * as sharedOutcome from "../../shared/peer-outcome.ts";
import * as relay from "./peer-outcome-relay.ts";
import { PeerOutcomeLedger, settlePeerOutcome, type PeerOutcomeDeps } from "./peer-outcome-relay.ts";
import { answeredItemKeys, PEER_ITEM_SCOPE, personItemKeyPrefix } from "./person-item-cards.ts";
import type { AttentionBot } from "./person-attention-relay.ts";

const MAIN: AttentionBot = { id: "bot-main", name: "Atlas" };

/** The production answer: the main bot checked the team bot's sweep and
 * answered it in their side exchange, nothing for the person. */
const SWEEP_ANSWER = [
  "Checked the sweep:",
  "- Time not logged on 3 tickets: nothing written, the entries need the person's hours.",
  "- Ticket bodies refused: permission denied on service notes (missing scope).",
  "- The real knot is the two slots booked on top of each other at 9:00; it stays on the day's list.",
].join("\n");

function world() {
  const threads = new Map<string, WireMessage[]>();
  const tasks = new Map<string, Partial<WireTask> & { threadId: string; title: string }>();
  tasks.set("main", { threadId: "main", title: "Atlas" });
  tasks.set("work", { threadId: "work", title: "@Nova · sweep", openedBy: { botId: "bot-nova", name: "Nova", kind: "work", at: 1 } });
  let next = 0;
  const append = (threadId: string, message: Partial<WireMessage>) => {
    const list = threads.get(threadId) ?? [];
    const row = { ...message, id: `m${next++}`, at: next } as WireMessage;
    list.push(row);
    threads.set(threadId, list);
    return row;
  };
  const say = (threadId: string, text: string, turnId = "turn-1") => append(threadId, { role: "bot", kind: "text", text, turnId });
  // the "Asked by" receipt of the team bot's request in the person's chat
  const receipt = append("main", { role: "bot", kind: "activity", tool: { name: "Sent to Atlas", input: "Sweep of the day", ok: true } as never, threadRef: { botId: MAIN.id, threadId: "work", title: "@Nova · sweep" }, from: { botId: "bot-nova", name: "Nova", color: "blue" } as never });
  const unread: string[] = [];
  const ledger = new PeerOutcomeLedger();
  let language: "fr" | "en" = "en";
  const pendingRow = (target: string, key: string) => (threads.get(target) ?? []).findLast((row) => row.kind === "options" && row.card?.askKey === key && !row.card.answered && !row.card.dismissed);
  const deps: PeerOutcomeDeps<AttentionBot> = {
    task: (_botId, threadId) => tasks.get(threadId) as never,
    messages: (threadId) => threads.get(threadId) ?? [],
    append: (threadId, message) => append(threadId, message as Partial<WireMessage>),
    patch: (threadId, messageId, patch) => {
      const list = threads.get(threadId) ?? [];
      const at = list.findIndex((row) => row.id === messageId);
      if (at >= 0) list[at] = { ...list[at]!, ...patch };
    },
    markUnread: (_botId, threadId) => { unread.push(threadId); },
    conversation: () => "main",
    agentConversation: () => false,
    routineRun: () => null,
    relayVia: (_botId, threadId) => (threadId === "work" ? "teammate" : undefined),
    takeRecorded: (threadId) => ledger.take(threadId),
    language: () => language,
    itemState: (_bot, target, key) => pendingRow(target, key) ? "pending" : answeredItemKeys(threads.get(target) ?? [], key).includes(key) ? "answered" : null,
  };
  // [D-20261211-016] the relay's deps hold no way to raise a card, to ring or
  // to start a turn of the bot (PeerOutcomeDeps): what it writes is in `threads`
  return { deps, say, threads, unread, ledger, receipt, setLanguage: (next: "fr" | "en") => { language = next; } };
}

const lines = (w: ReturnType<typeof world>) => (w.threads.get("main") ?? []).filter((row) => row.peerOutcome?.line);
const cardsIn = (w: ReturnType<typeof world>) => (w.threads.get("main") ?? []).filter((row) => row.kind === "options");
const PEER_PREFIX = personItemKeyPrefix(PEER_ITEM_SCOPE);

/** [D-20261211-016] What the owner saw on 0.8.201: one reply of a bot about
 * ONE cause (a teammate could not run: its engine subscription access was
 * removed, a provider 403). Two of its lines ask nothing, none is a question
 * of the bot to the person. Each line matched a word pattern (403,
 * permission, to confirm, left for you) and became a question card. */
const REFUSED_TEAMMATE_REPLY = [
  "Sweep done, here is what happened:",
  "- Scout could not run: 403, the organization removed its subscription access (permission denied).",
  "- I checked the schedule myself, nothing left to confirm on my side.",
  "- The key in Settings is the only thing left for you, or move Scout to another engine.",
].join("\n");

const REFUSED_TEAMMATE_REPLY_FR = [
  "Balayage fait :",
  "- Scout n'a pas pu rouler : 403, accès refusé faute de permission.",
  "- J'ai vérifié l'horaire moi-même, rien à confirmer.",
  "- Il reste à toi de connecter une clé, besoin de toi pour ça.",
].join("\n");

describe("settlePeerOutcome (#4238, D-20261211-016)", () => {
  it("a reply whose lines mention a 403, a permission, 'to confirm' or 'left for you' raises no card and writes no line", () => {
    for (const reply of [REFUSED_TEAMMATE_REPLY, REFUSED_TEAMMATE_REPLY_FR, SWEEP_ANSWER]) {
      const w = world();
      w.say("work", reply);
      const result = settlePeerOutcome({ bot: MAIN, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
      // settled at once as nothing for the person: the bot is not asked to
      // raise what its words seem to say, and the server raises nothing
      expect(result).toMatchObject({ settled: "nothing", line: false });
      expect(cardsIn(w)).toEqual([]);
      expect(lines(w)).toEqual([]);
      expect((w.threads.get("main") ?? []).filter((row) => row.attention)).toEqual([]);
      expect(w.unread).toEqual([]);
      const receipt = w.threads.get("main")!.find((row) => row.id === w.receipt.id);
      expect(receipt?.peerOutcome).toMatchObject({ kind: "nothing", items: [] });
      expect(receipt?.peerOutcome?.fallback).toBeUndefined();
    }
  });

  it("the server has no path left that reads a bot's words: no word patterns, no ask to the bot, no start-up back-fill", () => {
    // removed with [D-20261211-016]; a card comes from a bot's own ask only
    for (const gone of ["personWaitCues", "peerItemQuestion", "peerOutcomeNudge", "saysNothingForPerson", "cueLine"]) expect(sharedOutcome).not.toHaveProperty(gone);
    for (const gone of ["backfillPeerOutcomes", "fallbackItems"]) expect(relay).not.toHaveProperty(gone);
  });

  it("a bot's own ask still raises exactly one item: its card is the outcome, with one line naming the teammate", () => {
    const w = world();
    // the bot's ask_choice in the exchange drew ONE keyed card in the
    // person's conversation (server/widgets/chat-widgets.ts) and recorded it
    w.threads.get("main")!.push({ id: "c1", at: 5, role: "bot", kind: "options", card: { title: "q", subtitle: "Scout lost its engine access: connect a key, or move it to another engine?", options: ["Connect a key", "Move it"], askKey: "scout-engine", noHold: true } } as WireMessage);
    w.ledger.record("work", { key: "scout-engine", kind: "ask", text: "Scout lost its engine access: connect a key, or move it to another engine?", messageId: "c1" });
    w.say("work", REFUSED_TEAMMATE_REPLY);
    const result = settlePeerOutcome({ bot: MAIN, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    expect(result).toMatchObject({ settled: "asked", line: true });
    // exactly the bot's one card: the three lines of its reply add none
    expect(cardsIn(w).map((row) => row.card?.askKey)).toEqual(["scout-engine"]);
    expect(lines(w)).toHaveLength(1);
    expect(lines(w)[0]!.text).toBe("Nova: 1 thing needs you");
    expect(lines(w)[0]!.peerOutcome?.items).toEqual([{ key: "scout-engine", kind: "ask", text: "Scout lost its engine access: connect a key, or move it to another engine?", messageId: "c1" }]);
    expect(w.unread).toEqual(["main"]);
  });

  it("the items the bot raised are the outcome: keyed cards in the person's conversation and one line naming the teammate", () => {
    const w = world();
    w.ledger.record("work", { key: "slot-0900", kind: "ask", text: "Two slots at 9:00: which one stays, the client visit or the review?", messageId: "c1" });
    w.ledger.record("work", { key: "scope-service-notes", kind: "ask", text: "Grant the service notes scope", messageId: "c2" });
    w.ledger.record("work", { key: "offline", kind: "tell", text: "Two computers were offline this morning." });
    w.say("work", SWEEP_ANSWER);
    const result = settlePeerOutcome({ bot: MAIN, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    expect(result).toMatchObject({ settled: "asked", line: true });
    const [line] = lines(w);
    expect(line?.text).toBe("Nova: 2 things need you, 1 thing to know");
    expect(line?.peerOutcome?.from).toEqual({ botId: "bot-nova", name: "Nova" });
    // never the raw bot-to-bot text
    expect(line?.text).not.toContain("Checked the sweep");
    // the receipt opens what the request concluded
    const receipt = w.threads.get("main")!.find((row) => row.id === w.receipt.id);
    expect(receipt?.peerOutcome).toMatchObject({ kind: "asked", items: [{ key: "slot-0900" }, { key: "scope-service-notes" }, { key: "offline" }] });
    expect(w.unread).toEqual(["main"]);
  });

  it("the stored line is in the person's language", () => {
    const w = world();
    w.setLanguage("fr");
    w.ledger.record("work", { key: "a", kind: "ask", text: "Quelle plage garder ?", messageId: "c1" });
    w.ledger.record("work", { key: "b", kind: "ask", text: "Accorder la permission des notes ?", messageId: "c2" });
    w.say("work", REFUSED_TEAMMATE_REPLY_FR);
    settlePeerOutcome({ bot: MAIN, threadId: "work", turnId: "turn-1", ok: true }, w.deps);
    expect(lines(w)[0]!.text).toBe("Nova : 2 choses ont besoin de toi");
  });

  it("a turn with nothing for the person raises nothing and writes no line; the receipt says nothing", () => {
    const w = world();
    w.say("work", "Checked: all entries are logged and the schedule is clean.");
    expect(settlePeerOutcome({ bot: MAIN, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toMatchObject({ settled: "nothing", line: false });
    expect(cardsIn(w)).toEqual([]);
    expect(lines(w)).toEqual([]);
    expect(w.unread).toEqual([]);
    expect(w.threads.get("main")!.find((row) => row.id === w.receipt.id)?.peerOutcome?.kind).toBe("nothing");
  });

  it("the person's own conversation, an AI client's and a routine run's are not settled here", () => {
    const w = world();
    w.say("main", SWEEP_ANSWER);
    expect(settlePeerOutcome({ bot: MAIN, threadId: "main", turnId: "turn-1", ok: true }, w.deps)).toMatchObject({ settled: "none", reason: "not-peer" });
    w.say("work", SWEEP_ANSWER);
    expect(settlePeerOutcome({ bot: MAIN, threadId: "work", turnId: "turn-1", ok: true, runTurn: true }, w.deps)).toMatchObject({ settled: "none", reason: "run-reports" });
  });
});

// Removed with [D-20261211-016], the behaviour they held being the one the
// owner refused (the server made question cards out of a bot's sentences):
// - "reads the production answer's words as things waiting on the person"
//   and "does not treat the harness Full-access level line as a confirm cue
//   (#5431)": the word patterns (personWaitCues) are gone, so is their
//   boilerplate exception;
// - "a silent end whose words leave something on the person: the server asks
//   the bot once", "asked once, the bot says plainly that nothing waits on
//   the person" and "the same sweep an hour later adds nothing": the server
//   no longer asks the bot to raise what its words seem to say;
// - "asked once and still nothing raised: the server raises the items
//   itself", "French words: the cards ask in French", "an item the person
//   already answered is never asked or raised again" and "a turn whose text
//   says the work was refused for a permission raises the fix item": the
//   fallback raise is gone; the first test above holds the opposite;
// - the two "backfillPeerOutcomes" tests and "the start-up back-fill raises
//   its cards quiet": the start-up back-fill is gone; what start-up does now
//   (close the cards raised that way) is in composed-card-cleanup.test.ts.

describe("#4238 review: what the person is shown is exactly what happened, written once", () => {
  it("the attention relay carried this turn's items on its card: the receipt lists them, never 'nothing', and nothing is raised or written twice", () => {
    const w = world();
    w.say("work", "- [HUMAIN] Approve the quote for the new printer.");
    const result = settlePeerOutcome({
      bot: MAIN, threadId: "work", turnId: "turn-1", ok: true,
      carried: { keyed: [], card: { messageId: "att-1", items: [{ text: "Approve the quote for the new printer." }] } },
    }, w.deps);
    expect(result).toMatchObject({ settled: "asked", line: false });
    const receipt = w.threads.get("main")!.find((row) => row.id === w.receipt.id);
    expect(receipt?.peerOutcome?.kind).toBe("asked");
    expect(receipt?.peerOutcome?.items).toEqual([{ key: expect.stringMatching(/^item:peer:/), kind: "ask", text: "Approve the quote for the new printer.", onCard: true, messageId: "att-1" }]);
    expect(cardsIn(w)).toEqual([]);
    expect(lines(w)).toEqual([]);
  });

  it("an item a bot tagged for the person is its question whatever its words: a tagged line that names a 403 is not relabelled", () => {
    const w = world();
    w.say("work", "- [HUMAIN] 403 on the service notes: permission denied, grant the scope.");
    settlePeerOutcome({
      bot: MAIN, threadId: "work", turnId: "turn-1", ok: true,
      carried: { keyed: [{ key: `${PEER_PREFIX}hgrant`, text: "403 on the service notes: permission denied, grant the scope.", state: "raised" }] },
    }, w.deps);
    const receipt = w.threads.get("main")!.find((row) => row.id === w.receipt.id);
    expect(receipt?.peerOutcome?.items).toEqual([{ key: `${PEER_PREFIX}hgrant`, kind: "ask", text: "403 on the service notes: permission denied, grant the scope." }]);
  });

  it("items the relay raised as keyed cards are the outcome: new ones make the line, kept ones are nothing new, answered ones say so", () => {
    const w = world();
    w.say("work", "- [HUMAIN] Pick the slot.");
    // an answered card of an earlier sweep
    w.threads.get("main")!.push({ id: "old", at: 0, role: "bot", kind: "options", card: { title: "q", subtitle: "Grant notes", options: [], askKey: `${PEER_PREFIX}hgrant`, answered: "Done" } } as WireMessage);
    settlePeerOutcome({
      bot: MAIN, threadId: "work", turnId: "turn-1", ok: true,
      carried: { keyed: [{ key: `${PEER_PREFIX}hslot`, text: "Pick the slot.", state: "raised" }, { key: `${PEER_PREFIX}hgrant`, text: "Grant notes", state: "kept" }] },
    }, w.deps);
    const receipt = w.threads.get("main")!.find((row) => row.id === w.receipt.id);
    expect(receipt?.peerOutcome?.items.map((item) => [item.key.slice(PEER_PREFIX.length), Boolean(item.replaced), Boolean(item.answered)])).toEqual([["hslot", false, false], ["hgrant", true, true]]);
    expect(lines(w)).toHaveLength(1);
    expect(lines(w)[0]!.text).toBe("Nova: 1 thing needs you");
  });

  it("a person who set these cards to never: no outcome is written", () => {
    const w = world();
    w.deps.feedback = () => "muted";
    w.ledger.record("work", { key: "slot-0900", kind: "ask", text: "Which slot stays?", messageId: "c1" });
    w.say("work", SWEEP_ANSWER);
    expect(settlePeerOutcome({ bot: MAIN, threadId: "work", turnId: "turn-1", ok: true }, w.deps)).toEqual({ settled: "none", reason: "muted" });
    expect(lines(w)).toEqual([]);
    expect(w.threads.get("main")!.find((row) => row.id === w.receipt.id)?.peerOutcome).toBeUndefined();
  });
});
