// Property tests for shared/soul-sort.ts (#6173).
// Each property has a one-line comment above it explaining why it holds.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  SOUL_SORT_EXCERPT,
  soulSortExcerpt,
  soulSortNote,
  soulSortSaysSomething,
  type SoulSortKept,
  type SoulSortMove,
  type SoulSortReport,
} from "./soul-sort.ts";

// ---- generators -----------------------------------------------------------

const kindArb = fc.constantFrom("rule", "procedure", "reference", "fact") as fc.Arbitrary<SoulSortMove["kind"]>;
const reasonArb = fc.constantFrom("unsorted", "refused", "memory-off") as fc.Arbitrary<SoulSortKept["reason"]>;

// Text without newlines so soulSortNote can count lines reliably.
const safeTextArb: fc.Arbitrary<string> = fc
  .stringMatching(/[^ \t\n\r]+( +[^ \t\n\r]+)*/u, { maxLength: 120 })
  .filter((s) => s.length > 0);

// safeTextArb guarantees at least one non-whitespace char, so the excerpt
// is non-empty after whitespace collapse.
const nonEmptySafeTextArb: fc.Arbitrary<string> = fc
  .stringMatching(/[^ \t\n\r]+( +[^ \t\n\r]+)*/u, { maxLength: 120 })
  .filter((s) => s.trim().length > 0);

const moveArb: fc.Arbitrary<SoulSortMove> = fc.record({
  kind: kindArb,
  to: safeTextArb,
  text: safeTextArb,
  entries: fc.nat({ max: 200 }),
});

const keptArb: fc.Arbitrary<SoulSortKept> = fc.record({
  text: safeTextArb,
  reason: reasonArb,
  detail: fc.option(safeTextArb, { nil: undefined }),
});

const reportArb: fc.Arbitrary<SoulSortReport> = fc.record({
  moved: fc.array(moveArb, { maxLength: 6 }),
  kept: fc.array(keptArb, { maxLength: 6 }),
});

// ---- soulSortExcerpt -------------------------------------------------------

describe("soulSortExcerpt", () => {
  // The excerpt is always at most SOUL_SORT_EXCERPT characters: it either
  // returns the collapsed text (which fits) or slices to SOUL_SORT_EXCERPT - 1
  // then appends one ellipsis character.
  it("returns at most SOUL_SORT_EXCERPT characters for any input", () => {
    fc.assert(
      fc.property(fc.string(), (t) => {
        expect(soulSortExcerpt(t).length).toBeLessThanOrEqual(SOUL_SORT_EXCERPT);
      }),
    );
  });

  // The excerpt never contains a newline and never two consecutive spaces,
  // because .replace(/\s+/g, " ") collapses every whitespace run (including
  // newlines) to a single space before any other processing.
  it("contains no newline and no double-space run", () => {
    fc.assert(
      fc.property(fc.string(), (t) => {
        const result = soulSortExcerpt(t);
        expect(result).not.toMatch(/\n/);
        expect(result).not.toMatch(/  /);
      }),
    );
  });

  // Idempotent when the output already fits (length <= SOUL_SORT_EXCERPT and
  // no trailing ellipsis): collapsing whitespace on an already-collapsed string
  // is a no-op, and the function returns that same string.
  it("is idempotent when the collapsed text fits within SOUL_SORT_EXCERPT", () => {
    fc.assert(
      fc.property(nonEmptySafeTextArb, (t) => {
        const once = soulSortExcerpt(t);
        // Only apply when the output fits and was not truncated (no trailing …)
        fc.pre(once.length <= SOUL_SORT_EXCERPT && !once.endsWith("…"));
        expect(soulSortExcerpt(once)).toBe(once);
      }),
    );
  });

  // For text whose collapsed form fits in SOUL_SORT_EXCERPT the excerpt equals
  // the collapsed-and-trimmed text: a short text gives a short excerpt that is
  // exactly its whitespace-collapsed trimmed form.
  it("short text yields the whitespace-collapsed trimmed form", () => {
    fc.assert(
      fc.property(nonEmptySafeTextArb, (t) => {
        const result = soulSortExcerpt(t);
        // If the result did not get truncated (no trailing ellipsis), it must
        // equal the manual collapse-and-trim of the input.
        if (result.length < SOUL_SORT_EXCERPT && !result.endsWith("…")) {
          expect(result).toBe(t.replace(/\s+/g, " ").trim());
        }
      }),
    );
  });

  // soulSortExcerpt never throws: it only does string operations on a string
  // input, all of which are total (replace, slice, trim, template literal).
  it("never throws for any string input", () => {
    fc.assert(
      fc.property(fc.string(), (t) => {
        expect(() => soulSortExcerpt(t)).not.toThrow();
      }),
    );
  });
});

// ---- soulSortSaysSomething -------------------------------------------------

describe("soulSortSaysSomething", () => {
  // Returns false for null and undefined: the function short-circuits on
  // falsiness before reading .moved or .kept.
  it("is false for null and undefined", () => {
    fc.assert(
      fc.property(fc.constantFrom(null, undefined), (v) => {
        expect(soulSortSaysSomething(v as null | undefined)).toBe(false);
      }),
    );
  });

  // Returns false for a report with both lists empty: the Boolean() of
  // (0 || 0) is false.
  it("is false for a report with both lists empty", () => {
    fc.assert(
      fc.property(fc.constant(null), () => {
        const report: SoulSortReport = { moved: [], kept: [] };
        expect(soulSortSaysSomething(report)).toBe(false);
      }),
    );
  });

  // Returns true as soon as either list has at least one element: the Boolean()
  // of a non-zero length is true.
  it("is true when at least one list has an element", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.array(moveArb, { minLength: 1, maxLength: 4 }).chain((moved) =>
            fc.array(keptArb, { maxLength: 4 }).map((kept) => ({ moved, kept })),
          ),
          fc.array(keptArb, { minLength: 1, maxLength: 4 }).chain((kept) =>
            fc.array(moveArb, { maxLength: 4 }).map((moved) => ({ moved, kept })),
          ),
        ),
        (report) => {
          expect(soulSortSaysSomething(report)).toBe(true);
        },
      ),
    );
  });
});

// ---- soulSortNote ----------------------------------------------------------

describe("soulSortNote", () => {
  // soulSortNote never throws: it builds lines from the report fields using
  // only string operations (template literals, ternaries, array push/join) on
  // fields that are already present in the typed shape.
  it("never throws for any report", () => {
    fc.assert(
      fc.property(reportArb, (report) => {
        expect(() => soulSortNote(report)).not.toThrow();
      }),
    );
  });

  // For an empty report (no moves, no kept) the function produces an empty
  // string: both if-guards skip and the lines array stays empty, so join
  // returns "".
  it("returns the empty string for an empty report", () => {
    fc.assert(
      fc.property(fc.constant(null), () => {
        const report: SoulSortReport = { moved: [], kept: [] };
        expect(soulSortNote(report)).toBe("");
      }),
    );
  });

  // The note contains the text of every moved and kept item: each item's text
  // is interpolated into a line via template literal, so it appears verbatim
  // in the output (the texts generated here have no newlines, so they are not
  // split across lines).
  it("contains the text of every moved and kept item", () => {
    fc.assert(
      fc.property(
        fc.record({
          moved: fc.array(moveArb, { maxLength: 4 }),
          kept: fc.array(keptArb, { maxLength: 4 }),
        }),
        ({ moved, kept }) => {
          const note = soulSortNote({ moved, kept });
          for (const move of moved) {
            expect(note).toContain(move.text);
          }
          for (const k of kept) {
            expect(note).toContain(k.text);
          }
        },
      ),
    );
  });

  // The number of lines starting with "- " equals moved.length + kept.length:
  // each moved item produces one "- " line and each kept item produces one
  // "- " line (the texts have no newlines so none of them contribute extra
  // "- " lines).
  it("has exactly moved.length + kept.length lines starting with '- '", () => {
    fc.assert(
      fc.property(reportArb, (report) => {
        const note = soulSortNote(report);
        const dashLines = note.split("\n").filter((l) => l.startsWith("- ")).length;
        expect(dashLines).toBe(report.moved.length + report.kept.length);
      }),
    );
  });
});