// Property tests for the sentence shown for a schedule (part of #6173,
// family "parsing what a person stated"). Each fixed bug has a regression
// test for the one input that broke; these check the rule behind repeated
// fixes on generated expressions instead: whatever a person types (plausible
// fields, empty, Unicode, very long, with or without ";"), the words of the
// schedule never throw, never carry "undefined"/"NaN"/"null", and either say
// the schedule clearly or fall back to the custom label, never the raw
// expression. The fallback itself is protected by:
//   "out of range fields fall back: month 99 reads as Custom schedule"
//   ("61 9 * * *", kept as a passing property, not a defect).
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { cronCustomLabel, cronIsDescribed, cronScheduleLabel, cronScheduleWords } from "./cron-label.ts";
import type { RoutineCronSchedule } from "./routine-schedule.ts";

const LOCALES = ["en", "fr"] as const;

const minuteField = fc.constantFrom("0", "5", "30", "59", "15,45", "*/15", "*");
const hourField = fc.constantFrom("0", "8", "12", "23", "8-18", "*/2", "*");
const domField = fc.constantFrom("1", "15", "L", "1,15", "*/10", "*");
const monthField = fc.constantFrom("1", "6", "12", "JAN", "1,7", "jun-aug", "*");
const weekdayField = fc.constantFrom("0", "5", "MON", "1-5", "6,0", "1#2", "MON-FRI", "*");

/** One five-field expression, or several joined by ";", or junk: empty,
 * Unicode, very long, out of range, any mix of spaces and separators. */
const expressionArb = fc.oneof(
  {
    weight: 3,
    arbitrary: fc
      .tuple(minuteField, hourField, domField, monthField, weekdayField)
      .map(([m, h, d, mo, w]) => `${m} ${h} ${d} ${mo} ${w}`),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(minuteField, hourField, domField, monthField, weekdayField)
      .map(([m, h, d, mo, w]) => `${m} ${h} ${d} ${mo} ${w}; ${m} ${h} ${d} ${mo} ${w}`),
  },
  { weight: 2, arbitrary: fc.string({ minLength: 0, maxLength: 40 }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      "", " ", "  ;  ", "a;b;c", "0 9 * * *​", "0 9 * * éàü", "0 9 * * *\u{1F600}",
      "99 25 * * *", "0 9 99 * *", "100 9 * * *", "-5 9 * * *", "061 9 * * *",
      "0 9 * * * extra", "0 9 * * * ;", "; 0 9 * * *", "0\t9 * * *",
      "0 9 * * ".padEnd(1200, "x"), "é".repeat(600),
      "0 9 * * *; ".repeat(60),
    ),
  },
);

const scheduleArb = fc.record({
  expression: expressionArb,
  timeZone: fc.constantFrom("UTC", "America/New_York", "Asia/Kolkata", "Europe/Paris"),
});

const BAD_TOKENS = ["undefined", "NaN", "null"];

describe("the sentence of a schedule (#6173, parsing what a person stated)", () => {
  it("never throws and never leaks a token of code", () => {
    fc.assert(
      fc.property(scheduleArb, fc.constantFrom(...LOCALES), (schedule, locale) => {
        const words = cronScheduleWords(schedule as Pick<RoutineCronSchedule, "expression">, locale);
        expect(typeof words).toBe("string");
        expect(words.length).toBeGreaterThan(0);
        for (const token of BAD_TOKENS) expect(words).not.toContain(token);
      }),
      { numRuns: 300 },
    );
  });

  it("falls back to exactly the custom label when it is not described", () => {
    fc.assert(
      fc.property(scheduleArb, fc.constantFrom(...LOCALES), (schedule, locale) => {
        const described = cronIsDescribed(schedule as Pick<RoutineCronSchedule, "expression">, locale);
        const words = cronScheduleWords(schedule as Pick<RoutineCronSchedule, "expression">, locale);
        if (!described) expect(words).toBe(cronCustomLabel(locale));
      }),
      { numRuns: 300 },
    );
  });

  it("never repeats the raw expression in the sentence", () => {
    fc.assert(
      fc.property(scheduleArb, fc.constantFrom(...LOCALES), (schedule, locale) => {
        // Only expressions long enough to read as an expression: in "H" or
        // "3" the raw form is also an ordinary letter or digit of the label.
        const expression = schedule.expression.trim();
        if (expression.length < 3) return;
        const words = cronScheduleWords(schedule as Pick<RoutineCronSchedule, "expression">, locale);
        expect(words).not.toContain(expression);
      }),
      { numRuns: 300 },
    );
  });

  it("keeps the hour a person asked for in a daily schedule", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 59 }),
        fc.integer({ min: 0, max: 23 }),
        fc.constantFrom(...LOCALES),
        (minute, hour, locale) => {
          const expression = `${minute} ${hour} * * *`;
          const schedule = { type: "cron" as const, expression, timeZone: "UTC" };
          const words = cronScheduleWords(schedule, locale);
          const hh = String(hour).padStart(2, "0");
          const mm = String(minute).padStart(2, "0");
          expect(words).toContain(locale === "fr" ? `${hour} h ${mm}` : `${hh}:${mm}`);
          expect(cronIsDescribed(schedule, locale)).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("says the label is the words of the schedule followed by one space and the zone", () => {
    fc.assert(
      fc.property(scheduleArb, fc.constantFrom(...LOCALES), (schedule, locale) => {
        const full = { type: "cron" as const, ...schedule };
        const words = cronScheduleWords(full, locale);
        const label = cronScheduleLabel(full, locale);
        expect(label.startsWith(`${words} `)).toBe(true);
        const zone = label.slice(words.length + 1);
        expect(zone.length).toBeGreaterThan(0);
        expect(zone).not.toContain("/");
      }),
      { numRuns: 300 },
    );
  });

  // Kept property, fails on main and passes with the fix: "61 9 * * *" once
  // read "Every day at 61:00", a time no clock has. Now the minute is in
  // range, so the sentence falls back to the custom label and its next runs
  // say the rest.
  it("out of range fields fall back: month 99 reads as Custom schedule", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ min: 60, max: 500 }).map((minute) => `${minute} 9 * * *`),
          fc.integer({ min: 24, max: 100 }).map((hour) => `30 ${hour} * * *`),
          fc.integer({ min: 32, max: 100 }).map((day) => `30 9 ${day} * *`),
          // A yearly day no month has: "30 9 32 6 *" once read "Yearly on
          // June 32", "30 9 0 6 *" "June 0"; now the custom label, in both
          // languages.
          fc
            .tuple(
              fc.integer({ min: 0, max: 0 }),
              fc.integer({ min: 1, max: 12 }),
            )
            .map(([day, month]) => `30 9 ${day} ${month} *`),
          fc
            .tuple(
              fc.integer({ min: 32, max: 100 }),
              fc.integer({ min: 1, max: 12 }),
            )
            .map(([day, month]) => `30 9 ${day} ${month} *`),
        ),
        fc.constantFrom(...LOCALES),
        (expression, locale) => {
          const schedule = { type: "cron" as const, expression, timeZone: "UTC" };
          expect(cronScheduleWords(schedule, locale)).toBe(cronCustomLabel(locale));
        },
      ),
      { numRuns: 200 },
    );
  });
});