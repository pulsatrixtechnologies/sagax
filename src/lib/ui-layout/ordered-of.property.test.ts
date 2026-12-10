// Property tests for the rules the past layout-merge fixes protect (#6173):
// a saved zone order merged with the list of known ids keeps what the person
// chose, puts a missing id back at its default place, and never shows a hidden
// id. Generated inputs only; the source ordered-of.ts is not changed here.

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { fillMissingAtDefault, orderedOf } from "./ordered-of";

// The fixed id pool. "known" is a duplicate-free list of 0 to 6 of them;
// "order" and "hidden" are duplicate-free subsets (any order, so also shuffles);
// "dynamic" is one id outside "known", or absent, to stand for a dynamic id
// (a section id no fixed list knows).
const POOL = ["a", "b", "c", "d", "e", "f"];

const knownArb = fc.uniqueArray(fc.constantFrom(...POOL), {
  maxLength: POOL.length,
  selector: (id) => id,
});
const subsetArb = fc.uniqueArray(fc.constantFrom(...POOL), { selector: (id) => id });
const dynamicArb = fc.oneof(
  fc.constant(undefined),
  subsetArb.filter((ids) => ids.length > 0).map((ids) => ids[ids.length - 1]),
);

type Case = { order: string[]; hidden: string[]; known: string[]; dynamic?: string };

const caseArb: fc.Arbitrary<Case> = fc.record({
  known: knownArb,
  order: subsetArb,
  hidden: subsetArb,
  dynamic: dynamicArb,
});

describe("fillMissingAtDefault on generated inputs", () => {
  it("drops every hidden id", () => {
    fc.assert(fc.property(caseArb, ({ order, hidden, known, dynamic }) => {
      const filled = fillMissingAtDefault(
        withDynamic(order, dynamic), hidden, known,
      );
      for (const id of filled) expect(hidden).not.toContain(id);
    }), { seed: 6173, numRuns: 200 });
  });

  it("holds every known unhidden id exactly once", () => {
    fc.assert(fc.property(caseArb, ({ order, hidden, known, dynamic }) => {
      const filled = fillMissingAtDefault(
        withDynamic(order, dynamic), hidden, known,
      );
      const wanted = known.filter((id) => !hidden.includes(id));
      for (const id of wanted) {
        expect(filled.filter((other) => other === id)).toHaveLength(1);
      }
    }), { seed: 6173, numRuns: 200 });
  });

  it("keeps the relative order of the saved unhidden ids, dynamic ones included", () => {
    fc.assert(fc.property(caseArb, ({ order, hidden, known, dynamic }) => {
      const input = withDynamic(order, dynamic);
      const filled = fillMissingAtDefault(input, hidden, known);
      const kept = input.filter((id) => !hidden.includes(id));
      expect(filled.filter((id) => kept.includes(id))).toEqual(kept);
    }), { seed: 6173, numRuns: 200 });
  });

  it("creates no id outside the saved order and the known list", () => {
    fc.assert(fc.property(caseArb, ({ order, hidden, known, dynamic }) => {
      const filled = fillMissingAtDefault(
        withDynamic(order, dynamic), hidden, known,
      );
      const allowed = new Set([...order, ...known, ...(dynamic ? [dynamic] : [])]);
      for (const id of filled) expect(allowed.has(id)).toBe(true);
    }), { seed: 6173, numRuns: 200 });
  });

  it("is idempotent: applying it to its own result gives the same result", () => {
    fc.assert(fc.property(caseArb, ({ order, hidden, known, dynamic }) => {
      const once = fillMissingAtDefault(withDynamic(order, dynamic), hidden, known);
      const twice = fillMissingAtDefault(once, hidden, known);
      expect(twice).toEqual(once);
    }), { seed: 6173, numRuns: 200 });
  });

  // An empty order is the no-saved-preference case: the known list itself, in order.
  it("with an empty order, returns the known list minus the hidden ones", () => {
    fc.assert(fc.property(fc.record({ known: knownArb, hidden: subsetArb }),
      ({ known, hidden }) => {
        const filled = fillMissingAtDefault([], hidden, known);
        expect(filled).toEqual(known.filter((id) => !hidden.includes(id)));
      }), { seed: 6173, numRuns: 200 });
  });

  // A saved order that already lists every known id needs no filling: it comes
  // back minus the hidden ones (an id in both lists is hidden, so out).
  it("with an order that already holds every known id, returns it minus the hidden ones", () => {
    // Each key is generated on its own (fc.record does not share values across
    // keys); the case counts only when the saved order already lists every
    // known id, which is the situation this property is about.
    fc.assert(fc.property(caseArb, ({ order, hidden, known }) => {
      fc.pre(known.every((id) => order.includes(id)));
      const filled = fillMissingAtDefault(order, hidden, known);
      expect(filled).toEqual(order.filter((id) => !hidden.includes(id)));
    }), { seed: 6173, numRuns: 200 });
  });
});

describe("orderedOf on generated inputs", () => {
  const zoneArb = fc.record({ known: knownArb, order: subsetArb, hidden: subsetArb });

  it("is a sub-list of fillMissingAtDefault, restricted to the known ids", () => {
    fc.assert(fc.property(zoneArb, ({ order, hidden, known }) => {
      const zone = { order, hidden };
      const filled = fillMissingAtDefault(order, hidden, known)
        .filter((id) => known.includes(id));
      const result = orderedOf(zone, known);
      let cursor = 0;
      for (const id of result) {
        const at = filled.indexOf(id, cursor);
        expect(at).toBeGreaterThanOrEqual(0);
        cursor = at + 1;
      }
    }), { seed: 6173, numRuns: 200 });
  });

  it("has no duplicate and no hidden id", () => {
    fc.assert(fc.property(zoneArb, ({ order, hidden, known }) => {
      const zone = { order, hidden };
      const result = orderedOf(zone, known);
      const seen = new Set<string>();
      for (const id of result) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
        expect(hidden).not.toContain(id);
      }
    }), { seed: 6173, numRuns: 200 });
  });

  it("equals the known list without the hidden ones when the saved order is empty", () => {
    fc.assert(fc.property(fc.record({ known: knownArb, hidden: subsetArb }),
      ({ known, hidden }) => {
        const result = orderedOf({ order: [], hidden }, known);
        expect(result).toEqual(known.filter((id) => !hidden.includes(id)));
      }), { seed: 6173, numRuns: 200 });
  });
});
function withDynamic(order: string[], dynamic: string | undefined): string[] {
  return dynamic && !order.includes(dynamic) ? [...order, dynamic] : order;
}
