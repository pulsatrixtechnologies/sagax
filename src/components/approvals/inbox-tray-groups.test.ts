// The Inbox tray places requests that ask the same thing under the newest
// one (D-20261212-052, D-20261212-104). The rule is the shared one; these
// tests are about the rows: nothing leaves the list for good, the open
// request is never hidden, and a near copy keeps its own row.
import { describe, expect, it } from "vitest";

import type { InboxApproval } from "../../../shared/approvals-inbox";
import { caseInboxRow, caseInboxRowWith, generatedCaseSets, type CaseCard } from "../../../shared/waiting-card-groups.fixtures";
import { walkedRepeats } from "../../../shared/waiting-card-walk.fixtures";
import { placeInboxGroups } from "./inbox-tray-groups";

type Row = { key: string; entry: InboxApproval | null };
const rowOf = (card: CaseCard): Row => { const entry = caseInboxRow(card); return { key: entry.key, entry }; };
const place = (rows: Row[], open: string[] = [], selected: string | null = null) => placeInboxGroups(rows, (row) => row.entry, new Set(open), selected);
const lines = (rows: Row[], open: string[] = [], selected: string | null = null) => place(rows, open, selected)
  .map(({ item, fold, under }) => `${item.key.split(":req-")[1] ?? item.key}${fold ? ` [${fold.count} ${fold.open ? "open" : "closed"}]` : ""}${under ? " (under)" : ""}`);

const SETS = generatedCaseSets();
const set = SETS.find((each) => each.base.questions.length === 2)!;
const base: CaseCard = { ...set.base, id: "old", at: 1 };
const again: CaseCard = { ...set.repeats[1]!.other, id: "again", at: 2 };
const newest: CaseCard = { ...set.repeats[0]!.other, id: "newest", at: 4 };
const near: CaseCard = { ...set.nearCopies[0]!.other, id: "near", at: 3 };

describe("the Inbox tray's groups", () => {
  it("lists the newest of a group with a line that counts the others, and a near copy on its own row", () => {
    const rows = [rowOf(newest), rowOf(near), rowOf(again), rowOf(base)];
    expect(lines(rows)).toEqual(["newest [2 closed]", "near"]);
    expect(lines(rows, ["thread-one:req-newest"])).toEqual(["newest [2 open]", "again (under)", "old (under)", "near"]);
  });

  it("keeps an outcome and a notice in their place and never groups them", () => {
    const rows = [{ key: "outcome", entry: null }, rowOf(newest), { key: "notice", entry: null }, rowOf(base)];
    expect(lines(rows)).toEqual(["outcome", "newest [1 closed]", "notice"]);
  });

  it("opens the group of the request that is selected: the open request is never hidden", () => {
    const rows = [rowOf(newest), rowOf(near), rowOf(base)];
    expect(lines(rows, [], "thread-one:req-old")).toEqual(["newest [1 open]", "old (under)", "near"]);
  });

  it("lists the next newest once the newest is answered, and loses none", () => {
    const rows = [rowOf(near), rowOf(again), rowOf(base)];
    expect(lines(rows)).toEqual(["near", "again [1 closed]"]);
    expect(lines([rowOf(near), rowOf(base)])).toEqual(["near", "old"]);
  });

  it("gives every near copy of every generated card its own row, and one line for a strict repeat", () => {
    let pairs = 0;
    for (const each of SETS) {
      for (const pair of each.nearCopies) {
        expect(place([rowOf(pair.other), rowOf(pair.base)]).map((placed) => [placed.fold, placed.under]), pair.name).toEqual([[undefined, undefined], [undefined, undefined]]);
        pairs++;
      }
      for (const pair of each.repeats) {
        const placed = place([rowOf(pair.other), rowOf(pair.base)]);
        expect(placed.map((row) => row.fold?.count), pair.name).toEqual([1]);
        expect(place([rowOf(pair.other), rowOf(pair.base)], [placed[0]!.item.key]).map((row) => row.under), pair.name).toEqual([undefined, placed[0]!.item.key]);
        pairs++;
      }
    }
    // Reason: the generated cases grew. A copy in other letter case or with
    // spaces around is a near copy now, with ten more spellings per card.
    expect(pairs).toBe(3036);
  });

  it("gives the repeat its own row after any one-step change of its card, except a change to the card's own envelope", () => {
    const wrong: string[] = [];
    let changes = 0;
    for (const each of SETS) {
      const walk = walkedRepeats(each.base);
      for (const one of walk.cases) {
        const entry = caseInboxRowWith(walk.other, one.message);
        const placed = place([{ key: entry.key, entry }, rowOf(each.base)]);
        const folds = placed.map((row) => row.fold?.count);
        const right = one.same ? folds.length === 1 && folds[0] === 1 : folds.length === 2 && folds.every((fold) => fold === undefined);
        if (!right) wrong.push(`${each.name}: ${one.name}`);
        changes++;
      }
    }
    expect(wrong).toEqual([]);
    expect(changes).toBe(17424);
  });
});
