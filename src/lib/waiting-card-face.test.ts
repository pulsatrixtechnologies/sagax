// The client lists read a waiting card with the one shared reader
// (D-20261212-104): the pinned row, a task sheet and the desktop mascot's
// tray group exactly as the served list and the Inbox do. They are proven
// on the same generated cases (shared/waiting-card-groups.fixtures.ts), so
// no list has its own idea of "the same question".
// Reason for the change: this file once held two invoice examples for the
// task sheet alone. A list that is proven on its own examples can disagree
// with the next one, which is what the second review found between the
// Approvals screen and the pinned list. The invoices are now in the shared
// tests, for every list.
import { describe, expect, it } from "vitest";

import type { Pending } from "@/components/pending-approvals";
import { buildTray } from "@/components/floating-bots/tray";
import type { PinnedItem } from "@/lib/pending-question";
import type { WaitingItem } from "@/lib/use-waiting-cards";
import type { Message } from "@/state/store";
import { caseMessage, caseReads, caseServedItem, caseShows, generatedCaseSets, type CaseCard, type CasePair } from "../../shared/waiting-card-groups.fixtures";
import { formMessage, formServedItem, walkedForm, walkedRepeats } from "../../shared/waiting-card-walk.fixtures";
import { groupMembers, groupWaitingCards } from "../../shared/waiting-items";
import { pinnedWaitingFace, taskWaitingFace } from "./waiting-card-face";

type Carried = Record<string, unknown>;
const message = (card: CaseCard, carried: Carried = caseMessage(card)) => carried as unknown as Message;
const pending = (card: CaseCard, carried?: Carried): Pending => ({ requestId: `req-${card.id}`, tool: card.tool, detail: card.questions[0]!.text, message: message(card, carried) }) as Pending;

/** `carried`: the message the row holds instead of the card's own (a walked change). */
function pinnedItem(card: CaseCard, carried?: Carried): PinnedItem {
  const item = caseServedItem(card);
  return card.shape === "question"
    ? { kind: "question", key: card.id, at: card.at, item, message: message(card, carried) }
    : { kind: "approval", key: card.id, at: card.at, item, pending: pending(card, carried) };
}

type TaskItem = Extract<WaitingItem, { kind: "approval" | "question" }>;
function taskItem(card: CaseCard, carried?: Carried): TaskItem {
  return card.shape === "question"
    ? { kind: "question", message: message(card, carried), threadId: card.threadId, botId: card.botId }
    : { kind: "approval", pending: pending(card, carried), threadId: card.threadId, botId: card.botId };
}
const taskId = (item: TaskItem) => (item.kind === "question" ? item.message.id : item.pending.message.id).slice(2);

const SETS = generatedCaseSets();
const NEAR_COPIES: CasePair[] = SETS.flatMap((set) => set.nearCopies);
const REPEATS: CasePair[] = SETS.flatMap((set) => set.repeats);

const SURFACES = [
  { name: "the pinned list", group: (cards: CaseCard[]) => groupWaitingCards(cards.map((card) => pinnedItem(card)), pinnedWaitingFace).map((group) => groupMembers(group).map((item) => item.key)) },
  { name: "a task sheet", group: (cards: CaseCard[]) => groupWaitingCards(cards.map((card) => taskItem(card)), taskWaitingFace).map((group) => groupMembers(group).map(taskId)) },
];

describe("the client lists, on the generated cards", () => {
  it("reads the same cases as the shared tests", () => {
    // Reason: a copy in other letter case or with spaces around was counted
    // as a repeat. It is a near copy now, with ten more spellings per card.
    expect({ nearCopies: NEAR_COPIES.length, repeats: REPEATS.length }).toEqual({ nearCopies: 2892, repeats: 144 });
  });

  it("never groups a card with a near copy (D-20261212-104)", () => {
    for (const surface of SURFACES) {
      for (const pair of NEAR_COPIES) {
        expect(surface.group([pair.base, pair.other]), `${surface.name}: ${pair.name}`).toEqual([["base"], ["other"]]);
        expect(surface.group([pair.other, pair.base]), `${surface.name}: ${pair.name}`).toEqual([["other"], ["base"]]);
      }
    }
  });

  it("groups a strict repeat under the newest, and shows what each member shows (D-20261212-104)", () => {
    // Reason: the comparison lowered both sides. The face now shows each question and each choice as written.
    const plain = (questions: readonly { text: string; options: readonly string[] }[]) => questions.map((question) => ({ text: question.text, options: [...question.options] }));
    for (const pair of REPEATS) {
      for (const surface of SURFACES) {
        expect(surface.group([pair.base, pair.other]), `${surface.name}: ${pair.name}`).toEqual([["other", "base"]]);
      }
      for (const card of [pair.base, pair.other]) {
        expect(plain(pinnedWaitingFace(pinnedItem(card)).questions), pair.name).toEqual(caseShows(card));
        expect(plain(taskWaitingFace(taskItem(card)).questions), pair.name).toEqual(caseShows(card));
      }
    }
  });

  it("groups a whole list exactly as a person would, on each list", () => {
    for (const set of SETS) {
      const cards = [set.base, ...set.repeats.map((pair) => pair.other), ...set.nearCopies.map((pair) => pair.other)]
        .map((card, index): CaseCard => ({ ...card, id: `c${index}`, at: 1_000 + index }));
      const byReading = new Map<string, string[]>();
      for (const card of cards) byReading.set(caseReads(card), [...(byReading.get(caseReads(card)) ?? []), card.id]);
      const expected = [...byReading.values()].map((ids) => [...ids].sort()).sort();
      for (const surface of SURFACES) {
        expect(surface.group(cards).map((ids) => [...ids].sort()).sort(), `${surface.name}: ${set.name}`).toEqual(expected);
      }
    }
  });

  it("keeps the repeat apart after any one-step change of its card, except a change to the card's own envelope, on each list", () => {
    const wrong: string[] = [];
    let changes = 0;
    for (const set of SETS) {
      const walk = walkedRepeats(set.base);
      for (const each of walk.cases) {
        const groups = [
          groupWaitingCards([pinnedItem(set.base), pinnedItem(walk.other, each.message)], pinnedWaitingFace).length,
          groupWaitingCards([taskItem(set.base), taskItem(walk.other, each.message)], taskWaitingFace).length,
        ];
        if (groups.some((count) => count !== (each.same ? 1 : 2))) wrong.push(`${set.name}: ${each.name}`);
        changes++;
      }
    }
    expect(wrong).toEqual([]);
    expect(changes).toBe(17424);
  });

  it("groups a routine run's form with its strict repeat on the pinned list, and with no changed copy", () => {
    // A form is pinned as the served item itself: the same reader, the same key.
    const pinned = (id: string, at: number, carried?: Record<string, unknown>): PinnedItem => ({ kind: "other", key: id, at, item: formServedItem(id, at, carried) });
    const keys = (items: PinnedItem[]) => groupWaitingCards(items, pinnedWaitingFace).map((group) => groupMembers(group).map((item) => item.key));
    expect(keys([pinned("one", 500), pinned("two", 501)])).toEqual([["two", "one"]]);
    const changed = formMessage("two", 501);
    (changed.widget as { root: { confirm: { label: string } } }).root.confirm.label = "Send all";
    expect(keys([pinned("one", 500), pinned("two", 501, changed)])).toEqual([["one"], ["two"]]);
    const grouped = walkedForm().filter((each) => keys([pinned("one", 500), pinned("other", 2_000, each.message)]).length !== 2).map((each) => each.name);
    expect(grouped).toEqual([]);
  });

  it("keeps a sub-agent's question apart from the same question of its parent", () => {
    const [pair] = REPEATS;
    const own = taskItem(pair!.base);
    const delegated = { ...taskItem(pair!.other), from: "Draft the follow-ups" };
    expect(groupWaitingCards([own, taskItem(pair!.other)], taskWaitingFace)).toHaveLength(1);
    expect(groupWaitingCards([own, delegated], taskWaitingFace)).toHaveLength(2);
  });
});

describe("the desktop mascot's tray, on the generated permission cards", () => {
  const title = (tool: string) => `Needs you: ${tool}`;
  const row = (card: CaseCard) => ({ threadId: card.threadId, requestId: `req-${card.id}`, tool: card.tool, detail: card.questions[0]!.text, message: caseMessage(card) });
  const permissions = (pairs: CasePair[]) => pairs.filter((pair) => pair.base.shape === "permission" && pair.other.botId === pair.base.botId);

  it("gives a near copy its own row and folds a strict repeat into one, which still answers only its own request (D-20261212-104)", () => {
    const near = permissions(NEAR_COPIES);
    const repeats = permissions(REPEATS);
    // Reason: the generated cases grew by twelve spellings per card (other letter case, spaces around).
    expect({ near: near.length, repeats: repeats.length }).toEqual({ near: 618, repeats: 36 });
    for (const pair of near) {
      const { tray, targets } = buildTray({ botId: pair.base.botId, list: null, approvals: [row(pair.base), row(pair.other)], loading: false, now: 0, title });
      expect(tray.items.map((item) => item.id), pair.name).toEqual(["a0", "a1"]);
      expect([targets.get("a0"), targets.get("a1")].map((target) => target?.kind === "approval" && target.requestId), pair.name).toEqual(["req-base", "req-other"]);
    }
    for (const pair of repeats) {
      const { tray, targets } = buildTray({ botId: pair.base.botId, list: null, approvals: [row(pair.base), row(pair.other)], loading: false, now: 0, title });
      expect(tray.items.map((item) => item.id), pair.name).toEqual(["a0"]);
      expect(targets.get("a0"), pair.name).toMatchObject({ requestId: "req-other" });
      expect(tray.items[0]?.detail, pair.name).toContain("1 similar question");
    }
  });

  it("gives the repeat its own row after any one-step change of its card, except a change to the card's own envelope", () => {
    const wrong: string[] = [];
    let changes = 0;
    for (const set of SETS.filter((each) => each.base.shape === "permission")) {
      const walk = walkedRepeats(set.base);
      for (const each of walk.cases) {
        const approvals = [row(set.base), { ...row(walk.other), message: each.message }];
        const { tray, targets } = buildTray({ botId: set.base.botId, list: null, approvals, loading: false, now: 0, title });
        const right = each.same
          ? tray.items.length === 1 && (targets.get("a0") as { requestId?: string } | undefined)?.requestId === "req-other"
          : tray.items.length === 2;
        if (!right) wrong.push(`${set.name}: ${each.name}`);
        changes++;
      }
    }
    expect(wrong).toEqual([]);
    expect(changes).toBe(3564);
  });
});
