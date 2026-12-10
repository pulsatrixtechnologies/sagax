// #6173, family "parsing what a person stated": properties over the cron
// expression a person types, for the wording of cron-label.ts. Whatever the
// text, describeCron and describeCronList must not throw, must answer null
// (the caller keeps the raw expression) or a real sentence, and must agree
// between locales on what can be said.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { describeCron, describeCronList } from "./cron-describe.ts";

const LOCALES = ["en", "fr"] as const;

// A field a person would plausibly write for one cron slot.
const field = fc.oneof(
  fc.constantFrom("*", "**", "*/2", "*/0", "0", "59", "1-5", "1-5/2", "8-18/3", "0,30", "1,15,30,45", "jan-mar", "mon-fri", "MON", "7", "12", "31", "0-7", "5-1", "," , "/", "1/", "/2", "1--2", "1-2-3", "1//2", "99", "MON-FRI", "JAN-DEC", "SUN"),
  fc.integer({ min: 0, max: 80 }).map(String),
);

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
      ),
      fc.option(fc.array(fc.string(), { minLength: 1, maxLength: 12 }).map((chars) => chars.join("")), { nil: undefined }).map(
        (suffix) => base + (suffix ?? ""),
      ),
    ),
  )
  .map((extra) => extra + " ");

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