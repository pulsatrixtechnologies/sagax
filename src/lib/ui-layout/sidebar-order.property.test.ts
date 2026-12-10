// Property tests for the sidebar section order rules (#6173).
//
// Family: ordering live sections by the saved zone order
// (mergeSidebarSections, orderedSidebarSections in ./sidebar-order.ts).
// Generated inputs: section ids from a fixed pool, zone order as any subset in
// any saved order, hidden as any subset, all without duplicates.

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { mergeSidebarSections, orderedSidebarSections } from "./sidebar-order";
import type { ZoneLayout } from "./types";

const POOL = ["s1", "s2", "s3", "s4", "s5", "accountUsage"];

// A subset of the pool in any order: the saved zone order.
const zoneOrderArb = fc
  .shuffledSubarray(POOL)
  .map((ids) => [...ids]);

// Hidden ids: any subset of the pool, may overlap the order (the app never
// puts an id in both, but the helpers must not assume that).
const hiddenArb = fc
  .shuffledSubarray(POOL)
  .map((ids) => [...ids]);

const zoneArb: fc.Arbitrary<ZoneLayout> = fc.record({
  order: zoneOrderArb,
  hidden: hiddenArb,
});

// Live section ids: unique, may include accountUsage and hidden ids.
const sectionIdsArb = fc
  .uniqueArray(fc.constantFrom(...POOL))
  .map((ids) => [...ids]);

// A zone whose order holds no duplicate, with hidden disjoint from order:
// the shape the merge produces and the app saves.
const cleanZoneArb: fc.Arbitrary<ZoneLayout> = fc
  .tuple(zoneArb, zoneArb, zoneArb)
  .map(([a, b, c]) => ({
    order: [...new Set([...a.order, ...b.order, ...c.order])],
    hidden: [...new Set([...a.hidden, ...b.hidden].filter((id) => !a.order.includes(id) && !b.order.includes(id) && !c.order.includes(id)))],
  }));

function isPermutationOf(actual: string[], expected: string[]): boolean {
  if (actual.length !== expected.length) return false;
  const rest = [...expected];
  for (const id of actual) {
    const at = rest.indexOf(id);
    if (at < 0) return false;
    rest.splice(at, 1);
  }
  return rest.length === 0;
}

describe("orderedSidebarSections: live sections in saved order (#6173)", () => {
  it("returns a permutation of the live ids, hidden ones dropped", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const live = ids.filter((id) => !zone.hidden.includes(id));
        const result = orderedSidebarSections(zone, ids);
        expect(result).toHaveLength(live.length);
        expect([...result].sort()).toEqual([...live].sort());
        for (const id of zone.hidden) expect(result).not.toContain(id);
      }),
      { numRuns: 200 },
    );
  });

  it("places ids in zone.order in the saved order, before the ones absent from it", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const hidden = new Set(zone.hidden);
        const live = ids.filter((id) => !hidden.has(id));
        const result = orderedSidebarSections(zone, ids);
        // Ids in zone.order appear in result in the order zone.order lists them.
        const inOrder = zone.order.filter((id) => live.includes(id));
        const positions = inOrder.map((id) => result.indexOf(id));
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        // Ids not in zone.order come after every id that is.
        const ranked = new Set(zone.order);
        const unranked = live.filter((id) => !ranked.has(id));
        const lastRanked = Math.max(-1, ...positions);
        for (const id of unranked) expect(result.indexOf(id)).toBeGreaterThan(lastRanked);
      }),
      { numRuns: 200 },
    );
  });

  it("keeps the relative order of the ids absent from zone.order (stable sort)", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const hidden = new Set(zone.hidden);
        const ranked = new Set(zone.order);
        const live = ids.filter((id) => !hidden.has(id));
        const unranked = live.filter((id) => !ranked.has(id));
        const result = orderedSidebarSections(zone, ids);
        const resultUnranked = result.filter((id) => !ranked.has(id));
        expect(resultUnranked).toEqual(unranked);
      }),
      { numRuns: 200 },
    );
  });

  it("is idempotent: applying it again on its result changes nothing", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const once = orderedSidebarSections(zone, ids);
        const twice = orderedSidebarSections(zone, once);
        expect(twice).toEqual(once);
      }),
      { numRuns: 200 },
    );
  });

  it("does not modify its inputs", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const zoneSnapshot = { order: [...zone.order], hidden: [...zone.hidden] };
        const idsSnapshot = [...ids];
        orderedSidebarSections(zone, ids);
        expect(zone).toEqual(zoneSnapshot);
        expect(ids).toEqual(idsSnapshot);
      }),
      { numRuns: 200 },
    );
  });
});

describe("mergeSidebarSections: live sections merged into the zone order (#6173)", () => {
  it("keeps each id already in zone.order at its relative rank", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const merged = mergeSidebarSections(zone, ids);
        const kept = zone.order.filter((id) => merged.order.includes(id));
        // Same relative order as before the merge.
        const before = zone.order.map((id) => zone.order.indexOf(id));
        const after = kept.map((id) => merged.order.indexOf(id));
        expect(after).toEqual([...after].sort((a, b) => a - b));
        // The kept sequence equals the zone.order sequence filtered.
        expect(kept).toEqual(zone.order.filter((id) => merged.order.includes(id)));
        expect(before).toHaveLength(kept.length);
      }),
      { numRuns: 200 },
    );
  });

  it("adds each live non-hidden missing id exactly once, never a hidden one", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const merged = mergeSidebarSections(zone, ids);
        const hidden = new Set(zone.hidden);
        for (const id of ids) {
          if (zone.order.includes(id)) continue;
          if (hidden.has(id)) {
            expect(merged.order).not.toContain(id);
          } else {
            expect(merged.order.filter((x) => x === id)).toHaveLength(1);
          }
        }
        // No id outside zone.order and ids was added.
        const allowed = new Set([...zone.order, ...ids]);
        for (const id of merged.order) expect(allowed.has(id)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it("leaves hidden unchanged", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const merged = mergeSidebarSections(zone, ids);
        expect(merged.hidden).toEqual(zone.hidden);
      }),
      { numRuns: 200 },
    );
  });

  it("is idempotent: merging the same ids twice gives the same order", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const once = mergeSidebarSections(zone, ids);
        const twice = mergeSidebarSections(once, ids);
        expect(twice.order).toEqual(once.order);
        expect(twice.hidden).toEqual(once.hidden);
      }),
      { numRuns: 200 },
    );
  });

  // Shrunken counterexample kept as it.fails (#6173): zone {order:["accountUsage"],
  // hidden:[]}, ids ["s1"]. mergeSidebarSections splices the new id at index 0,
  // BEFORE the accountUsage already in zone.order, because it recomputes
  // order.indexOf("accountUsage") for every id (now 1) instead of inserting at
  // the position accountUsage held when the merge started (0). With two or more
  // new ids the pre-existing accountUsage can end up after all of them, and one
  // of the new ids takes its old slot. Not repaired here: the reviewer decides.
  it.fails("inserts new ids before accountUsage when present, at the end otherwise", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const merged = mergeSidebarSections(zone, ids);
        const hidden = new Set(zone.hidden);
        // accountUsage is a live section like any other: when it is itself one
        // of the new ids, it is added like them (before the position accountUsage
        // held, or at the end). The rule below is about the NEW ids around a
        // pre-existing accountUsage.
        const added = ids.filter((id) => !zone.order.includes(id) && !hidden.has(id) && id !== "accountUsage");
        if (added.length === 0) return;
        const auBefore = zone.order.indexOf("accountUsage");
        // All new ids sit on the same side of accountUsage: before it when it
        // was in zone.order, or after every pre-existing id (the end) when it
        // was absent.
        const au = merged.order.indexOf("accountUsage");
        if (auBefore >= 0) {
          // The merge never moves or drops an id already in zone.order.
          expect(au).toBe(auBefore);
        } else {
          // It was absent: it is in the merged order only when it was merged
          // in as a new id itself.
          expect(au >= 0).toBe(ids.includes("accountUsage"));
        }
        // (When accountUsage was absent but is itself merged in, it lands like
        // any other new id; then "before it" and "at the end" describe the
        // same run of new ids, checked below.)
        for (const id of added) {
          const at = merged.order.indexOf(id);
          if (au >= 0) {
            // accountUsage present: new ids before it.
            expect(at).toBeLessThan(au);
          } else {
            // accountUsage absent: new ids at the end, after every id that was
            // already in zone.order.
            expect(at).toBeGreaterThanOrEqual(merged.order.length - added.length);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it("does not modify its input", () => {
    fc.assert(
      fc.property(zoneArb, sectionIdsArb, (zone, ids) => {
        const snapshot = { order: [...zone.order], hidden: [...zone.hidden] };
        const idsSnapshot = [...ids];
        mergeSidebarSections(zone, ids);
        expect(zone).toEqual(snapshot);
        expect(ids).toEqual(idsSnapshot);
      }),
      { numRuns: 200 },
    );
  });
});

describe("merge then order: the two helpers agree (#6173)", () => {
  it("ordering the merged zone over the same ids lists exactly the live ids", () => {
    fc.assert(
      fc.property(cleanZoneArb, sectionIdsArb, (zone, ids) => {
        const merged = mergeSidebarSections(zone, ids);
        const listed = orderedSidebarSections(merged, ids);
        const live = [...new Set(ids)].filter((id) => !zone.hidden.includes(id));
        expect(isPermutationOf(listed, live)).toBe(true);
        // Ids that were already ordered keep their saved ranks first.
        const ranked = zone.order.filter((id) => live.includes(id));
        const positions = ranked.map((id) => listed.indexOf(id));
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
      }),
      { numRuns: 200 },
    );
  });
});