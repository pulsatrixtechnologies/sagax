// Property tests for the sidebar fallback rules (#6173, selection family).
// A fixed bug gets one regression test for the one input that broke it; these
// turn the rules behind the repeated fixes around "what the main column falls
// back on when nothing that exists is selected" into properties on generated
// inputs. The rules live in src/lib/selection-fallback.ts (read only here):
// a fallback only lands on a conversation the sidebar lists, preferring bots
// over groups, and stays "" when nothing is listed.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  botListedInSidebar,
  fallbackSelection,
  groupHiddenFromSidebar,
  selectionListed,
} from "./selection-fallback";
import { hiddenKey } from "./sidebar-hidden";

interface Bot { id: string; hidden?: boolean }
interface Group { id: string; dm?: boolean; peopleDm?: boolean; humanIds?: readonly string[] }

// Neutral ids only (the repository is public): ids carry no real names.
const newId = (prefix: string) => fc.uuid().map((u) => `${prefix}-${u.slice(0, 8)}`);

// A bot, optionally marked hidden by the server (never in the hidden set:
// that is a person's choice, tested apart).
const botArb: fc.Arbitrary<Bot> = fc
  .record({ id: newId("bot"), hidden: fc.boolean() })
  .map((bot) => ({ id: bot.id, hidden: bot.hidden }));

// A group. A dm is a bot-to-bot channel; a peopleDm is a direct conversation
// between two people, and may also carry dm in generated data: the code path
// treats a dm with people as a peopleDm only when it holds humanIds, and a
// peopleDm always holds them (server/people/people-dms.ts), so the generator
// keeps that shape: peopleDm implies humanIds.
const groupArb: fc.Arbitrary<Group> = fc
  .record({
    id: newId("group"),
    dm: fc.boolean(),
    peopleDm: fc.boolean(),
    humanIds: fc.array(newId("person"), { minLength: 0, maxLength: 4 }),
  })
  .map((group) => ({
    ...group,
    humanIds: group.peopleDm && group.humanIds.length === 0 ? ["person-00000000"] : group.humanIds,
  }));

const peopleOf = (groups: readonly Group[]): string[] =>
  Array.from(new Set(groups.flatMap((group) => (group.peopleDm ? (group.humanIds ?? []) : []))));

// A generated case: distinct bots and groups, plus a hidden set built from
// keys that may name a generated entry or an unknown one (extra keys over
// unknown ids must change nothing).
const caseArb = fc
  .tuple(
    fc.uniqueArray(botArb, { selector: (bot) => bot.id, maxLength: 6 }),
    fc.uniqueArray(groupArb, { selector: (group) => group.id, maxLength: 6 }),
  )
  .chain(([bots, groups]) =>
    fc
      .array(
        fc.oneof(
          ...bots.map((bot) => fc.constant(hiddenKey("bot", bot.id))),
          ...groups.map((group) => fc.constant(hiddenKey("group", group.id))),
          ...peopleOf(groups).map((person) => fc.constant(hiddenKey("person", person))),
          fc.constant("bot-unknown"),
          fc.constant("group-unknown"),
          fc.constant("person-unknown"),
        ),
        { maxLength: 8 },
      )
      .map((keys) => ({ bots, groups, hidden: new Set(keys) })),
  );

describe("the sidebar fallback (selection family)", () => {
  it("the fallback is always \"\" or an id the sidebar lists", () => {
    fc.assert(
      fc.property(caseArb, ({ bots, groups, hidden }) => {
        const pick = fallbackSelection(bots, groups, hidden);
        if (pick === "") return true;
        const known = [...bots, ...groups].some((entry) => entry.id === pick);
        expect(known, `fallback ${pick} names an entry the person does not have`).toBe(true);
        // selectionListed of the fallback's own result is true when not "".
        expect(selectionListed(bots, groups, pick, hidden)).toBe(true);
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it("the fallback is \"\" exactly when no bot and no non-dm group is listed", () => {
    fc.assert(
      fc.property(caseArb, ({ bots, groups, hidden }) => {
        const anyListed =
          bots.some((bot) => botListedInSidebar(bot, hidden)) ||
          groups.some((group) => !group.dm && !groupHiddenFromSidebar(group, hidden));
        expect(fallbackSelection(bots, groups, hidden) === "").toBe(!anyListed);
      }),
      { numRuns: 200 },
    );
  });

  it("a listed bot is always preferred over any group", () => {
    fc.assert(
      fc.property(caseArb, ({ bots, groups, hidden }) => {
        const first = bots.find((bot) => botListedInSidebar(bot, hidden));
        if (!first) return true;
        expect(fallbackSelection(bots, groups, hidden)).toBe(first.id);
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it("with no listed bot, the first group that is not a dm and not hidden wins", () => {
    fc.assert(
      fc.property(caseArb, ({ bots, groups, hidden }) => {
        if (bots.some((bot) => botListedInSidebar(bot, hidden))) return true;
        const expected = groups.find((group) => !group.dm && !groupHiddenFromSidebar(group, hidden))?.id ?? "";
        expect(fallbackSelection(bots, groups, hidden)).toBe(expected);
      }),
      { numRuns: 200 },
    );
  });

  it("an empty or unknown id is never listed", () => {
    fc.assert(
      fc.property(
        caseArb,
        fc.option(fc.string({ maxLength: 8 }), { nil: undefined }),
        ({ bots, groups, hidden }, stranger) => {
          expect(selectionListed(bots, groups, "", hidden)).toBe(false);
          if (stranger !== undefined) {
            const known = [...bots, ...groups].some((entry) => entry.id === stranger);
            if (!known) expect(selectionListed(bots, groups, stranger, hidden)).toBe(false);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("hiding a bot unlists exactly that bot and moves the others' status not at all", () => {
    fc.assert(
      fc.property(
        fc
          .uniqueArray(botArb, { selector: (bot) => bot.id, minLength: 1, maxLength: 6 })
          .chain((bots) =>
            fc
              .record({
                bots: fc.constant(bots),
                groups: fc.uniqueArray(groupArb, { selector: (group) => group.id, maxLength: 4 }),
                extra: fc.array(fc.oneof(fc.constant("bot-unknown"), fc.constant("group-unknown")), { maxLength: 2 }),
                target: fc.nat({ max: Math.max(0, bots.length - 1) }),
              }),
          ),
        ({ bots, groups, extra, target }) => {
          const bot = bots[target % bots.length];
          const key = hiddenKey("bot", bot.id);
          const before = new Set(extra);
          const after = new Set([...extra, key]);
          // The hidden bot is unlisted, and only by its own key.
          expect(botListedInSidebar(bot, before)).toBe(!bot.hidden);
          expect(botListedInSidebar(bot, after)).toBe(false);
          // Every other bot and group keeps its status.
          for (const other of bots) {
            if (other.id === bot.id) continue;
            expect(botListedInSidebar(other, after)).toBe(botListedInSidebar(other, before));
          }
          for (const group of groups) {
            expect(groupHiddenFromSidebar(group, after)).toBe(groupHiddenFromSidebar(group, before));
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("a bot the server marks hidden is never listed", () => {
    fc.assert(
      fc.property(
        fc.record({ id: newId("bot"), extraKeys: fc.array(fc.constant("group-unknown"), { maxLength: 2 }) }),
        ({ id, extraKeys }) => {
          const hidden = new Set(extraKeys);
          expect(botListedInSidebar({ id, hidden: true }, hidden)).toBe(false);
          expect(selectionListed([{ id, hidden: true }], [], id, hidden)).toBe(false);
        },
      ),
      { numRuns: 50 },
    );
  });

  it("adding keys to the hidden set never lists what was not listed (monotonicity)", () => {
    fc.assert(
      fc.property(caseArb, ({ bots, groups, hidden }) => {
        const more = new Set([...hidden, "bot-unknown", "group-unknown", "person-unknown"]);
        for (const entry of [...bots, ...groups]) {
          const before = selectionListed(bots, groups, entry.id, hidden);
          const after = selectionListed(bots, groups, entry.id, more);
          // The three added keys name unknown ids, so nothing unlists; and a
          // larger hidden set can only unlist, never list.
          expect(after).toBe(before);
          if (!before) expect(after).toBe(false);
        }
        // The fallback of the larger set is "" or a fallback of the smaller one.
        const after = fallbackSelection(bots, groups, more);
        expect(after === "" || selectionListed(bots, groups, after, hidden)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});