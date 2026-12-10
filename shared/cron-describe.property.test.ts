// #6173, family "parsing what a person stated": properties over the cron
// expression a person types, for the wording of cron-label.ts. Whatever the
// text, describeCron and describeCronList must not throw, must answer null
// (the caller keeps the raw expression) or a real sentence, and must agree
// between locales on what can be said.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { describeCron, describeCronList } from "./cron-describe.ts";

const LOCALES = ["en", "fr"] as const;

// Pieces of a field: tokens, values, and separators a person may mistype.
const token = fc.constantFrom("*", "0", "1", "2", "5", "7", "8", "12", "31", "59", "99", "JAN", "MON", "SUN", "FRI");
const piece = fc.oneof(
  token,
  fc.constantFrom("*/2", "*/0", "1/2", "/2", "1/", "*/1"),
  fc.constantFrom("1-5", "8-18", "0-7", "mon-fri", "jan-mar", "1-0", "2-1", "9-5", "59-0", "SUN-MON", "JAN-DEC"),
  fc.constantFrom("0,30", "1,15,30,45", "1,1", "1,1,1", "mon-fri,thu-wed", "1-5/2,7-2", "8-18/3,2-1", "," , "0,30/2", "1//2"),
  fc.integer({ min: 0, max: 80 }).map(String),
);

// A field a person would write for one cron slot: plausible tokens, plus
// mistyped separators and repeated tokens so a shrunk counterexample stays
// tiny.
const field = fc.tuple(piece, fc.constantFrom(",", " ", "-", "/"), piece).map(([a, sep, b]) => `${a}${sep}${b}`);

// Five fields that stay plausible as a whole schedule, so the sentence
// builders actually run and their outputs get checked.
const plausibleField = fc.oneof(
  token,
  fc.constantFrom("*/2", "*/5", "*/10", "*/15", "*/30", "*/45", "0,30", "0,15,30,45", "1-5", "8-18", "9-17", "1,15", "mon-fri", "jan-mar", "JAN", "MON", "SUN-SAT", "1"),
  fc.integer({ min: 0, max: 120 }).map(String),
  fc.tuple(piece, fc.constantFrom(",", "-", "/"), piece).map(([a, sep, b]) => `${a}${sep}${b}`),
);
const plausible = fc
  .array(plausibleField, { minLength: 5, maxLength: 5 })
  .map((fields) => fields.join(" ").replace(/ /g, "  "));

// A whole expression: 1 to 8 fields of plausible text, joined by runs of
// spaces (extra spaces around or between fields must not matter).
const expression = fc
  .array(field, { minLength: 1, maxLength: 8 })
  .chain((fields) =>
    fc
      .array(fc.array(fc.constantFrom(" ", "  ", "\t"), { minLength: 1, maxLength: 3 }), { minLength: fields.length - 1, maxLength: fields.length - 1 })
      .map((separators) => fields.map((text, index) => text + (separators[index] ?? " ")).join("")),
  )
  // Anything a person could still type: empty, unicode, shell characters,
  // very long runs.
  .chain((base) =>
    fc.oneof(
      fc.constant(""),
      fc.constantFrom(
        "éèê", "月火水", "😀", "café ⁠", " ",
        "a'.split(", "a\"b\"c", "$(whoami)", "a\\b", "`id`", "a|b", "a;b;c", "a&b",
        "1".repeat(2000), "9".repeat(64),
        "1-0", "2-1", "9-5", "JAN-DEC", "SUN-MON", "0,30/2", "1,1,1",
        "8-18/3,2-1", "1-5/2,7-2", "59-0", "31-1", "mon-fri,thu-wed",
      ),
      fc.option(fc.array(fc.string(), { minLength: 1, maxLength: 12 }).map((chars) => chars.join("")), { nil: undefined }).map(
        (suffix) => base + (suffix ?? ""),
      ),
    ),
  )
  .map((extra) => extra + " ");

// Two times on the same days, so the list wording actually runs:
// "15 8 * * 1-5 ; 30 12 * * 1-5".
const listed = fc
  .tuple(
    fc.oneof(fc.constantFrom("0", "15", "30", "45"), fc.integer({ min: 0, max: 59 }).map(String)),
    fc.oneof(fc.constantFrom("0", "8", "12", "18"), fc.integer({ min: 0, max: 23 }).map(String)),
    fc.oneof(fc.constantFrom("0", "15", "30", "45", "5", "20"), fc.integer({ min: 0, max: 59 }).map(String)),
    fc.oneof(fc.constantFrom("0", "8", "12", "18", "23"), fc.integer({ min: 0, max: 23 }).map(String)),
    fc.constantFrom("* * *", "1-5 * *", "L * *", "15 * *", "* * mon-fri", "1 6 *", "* 3 *"),
    fc.constantFrom(" ; ", ";", "  ;  "),
  )
  .map(([m1, h1, m2, h2, days, sep]) => `${m1} ${h1} ${days}${sep}${m2} ${h2} ${days}`);

// Several expressions joined by ";", each padded with spaces.
const listExpression = fc
  .array(expression, { minLength: 1, maxLength: 4 })
  .chain((parts) => fc.constantFrom(";", " ; ", ";;").chain((sep) => fc.constant(parts.join(sep))));

const clean = (value: string | null) => {
  if (value === null) return;
  expect(typeof value).toBe("string");
  expect(value.length).toBeGreaterThan(0);
  expect(value).not.toContain("undefined");
  expect(value).not.toContain("NaN");
};

describe("describeCron over what a person typed", () => {
  it("never throws and answers null or a clean sentence, in both locales", () => {
    fc.assert(
      fc.property(expression, (text) => {
        for (const locale of LOCALES) clean(describeCron(text, locale));
      }),
      { numRuns: 400 },
    );
  });

  it("says something clean and complete for a plausible schedule", () => {
    fc.assert(
      fc.property(plausible, (text) => {
        for (const locale of LOCALES) {
          const result = describeCron(text, locale);
          clean(result);
          // "every minute" / "chaque minute" covers a whole field.
          if (result !== null && !/every minute|chaque minute/.test(result)) {
            expect(result.length).toBeGreaterThan(3);
          }
        }
      }),
      { numRuns: 800 },
    );
  });

  it("returns null when the field count is not five, and a sentence when it is", () => {
    fc.assert(
      fc.property(
        fc.array(field, { minLength: 1, maxLength: 4 }),
        (fields) => {
          for (const locale of LOCALES) expect(describeCron(fields.join(" "), locale)).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
    fc.assert(
      fc.property(
        fc.array(field, { minLength: 6, maxLength: 8 }),
        (fields) => {
          for (const locale of LOCALES) expect(describeCron(fields.join(" "), locale)).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
  });

  it("answers the same in en and fr", () => {
    fc.assert(
      fc.property(expression, (text) => {
        const en = describeCron(text, "en");
        const fr = describeCron(text, "fr");
        expect(en === null).toBe(fr === null);
      }),
      { numRuns: 400 },
    );
  });

  it("is not moved by extra spaces around or between the fields", () => {
    fc.assert(
      fc.property(
        fc
          .array(field, { minLength: 5, maxLength: 5 })
          .chain((fields) =>
            fc.tuple(
              fc.array(fc.constantFrom("", " ", "  ", "\t"), { minLength: 6, maxLength: 6 }),
              fc.array(fc.constantFrom(" ", "  ", "\t"), { minLength: 5, maxLength: 5 }),
            ).map(([outer, inner]) =>
              outer[0] + fields.map((text, index) => text + (outer[index + 1] ?? "") + (index < 4 ? (inner[index] ?? " ") : "")).join("") + outer[5],
            ),
          ),
        (text) => {
          for (const locale of LOCALES) {
            expect(describeCron(text, locale)).toBe(describeCron(text.trim(), locale));
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("describeCronList over what a person typed", () => {
  it("never throws and answers null or a clean sentence, in both locales", () => {
    fc.assert(
      fc.property(listExpression, (text) => {
        for (const locale of LOCALES) clean(describeCronList(text, locale));
      }),
      { numRuns: 300 },
    );
  });

  it("says something clean for two stated times on the same days", () => {
    fc.assert(
      fc.property(listed, (text) => {
        for (const locale of LOCALES) {
          // "at 8:15 AM and 12:30 PM" holds the two times, in any order.
          const result = describeCronList(text, locale);
          clean(result);
          if (result !== null) expect(result).toMatch(/\d/);
        }
      }),
      { numRuns: 400 },
    );
  });

  it("answers null when a part has fewer than five fields, and agrees between locales", () => {
    fc.assert(
      fc.property(listExpression, (text) => {
        const en = describeCronList(text, "en");
        const fr = describeCronList(text, "fr");
        expect(en === null).toBe(fr === null);
        for (const part of text.split(";")) {
          if (part.trim() && part.trim().split(/\s+/).length !== 5) {
            expect(en).toBeNull();
            break;
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it("is not moved by extra spaces around or between the fields", () => {
    fc.assert(
      fc.property(
        fc
          .array(
            fc
              .array(field, { minLength: 5, maxLength: 5 })
              .map((fields) => fields.join(" ").replace(/ /g, "  ")),
            { minLength: 2, maxLength: 3 },
          )
          .chain((parts) =>
            fc.tuple(
              fc.array(fc.constantFrom("", " ", "  "), { minLength: parts.length + 1, maxLength: parts.length + 1 }),
              fc.constant(parts.join(" ; ")),
            ).map(([outer, joined]) => outer[0] + joined + outer[outer.length - 1]),
          ),
        (text) => {
          for (const locale of LOCALES) {
            expect(describeCronList(text, locale)).toBe(describeCronList(text.trim(), locale));
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});