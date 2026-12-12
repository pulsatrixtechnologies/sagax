// Property tests for the schedule a person picks and then reads back
// (#6173, family "parsing what a person stated"): the clock parser, the
// normalization of times, and the model-to-cron-to-model round trip. The
// rules these protect come from repeated fixes: times that share minutes go
// in one expression and other minutes in one each ("15 8 …; 30 12 …"),
// seven days read back as daily, Monday to Friday as weekdays, the last day
// of a year as 31. Every property holds on generated inputs, so the next
// neighbour of a past bug is caught before a person meets it.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  cronToScheduleModel,
  defaultScheduleModel,
  EVERY_HOURS,
  EVERY_MINUTES,
  normalizeTimes,
  parseClock,
  scheduleModelToCron,
  type ScheduleModel,
} from "./schedule-model";

const HH_MM = /^\d{2}:\d{2}$/;
const expressionOf = (model: ScheduleModel) => {
  const built = scheduleModelToCron(model);
  if (!("expression" in built)) throw new Error("expected an expression, got " + built.problem);
  return built.expression;
};

/** A valid model of any frequency with its allowed values. The times list
 * never shrinks to empty: the default model then makes the empty list the
 * one input every generated model shares, and no time ever gets generated. */
const validModels: fc.Arbitrary<ScheduleModel> = fc.record({
  frequency: fc.constantFrom("hourly", "daily", "weekdays", "days", "monthly", "yearly", "every" as const),
  times: fc.array(fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
    .map(([hour, minute]) => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`), { minLength: 2, maxLength: 5 }),
  minute: fc.integer({ min: 0, max: 59 }),
  weekdays: fc.subarray([0, 1, 2, 3, 4, 5, 6], { minLength: 1 }),
  monthDay: fc.constantFrom(1, 15, 31, "last" as const),
  month: fc.integer({ min: 1, max: 12 }),
  every: fc.constantFrom(...EVERY_MINUTES, ...EVERY_HOURS),
  unit: fc.constantFrom("minutes", "hours" as const),
});

/** A text that no parser should trip over: empty, Unicode, long, with ";"
 * and extra whitespace. */
const generatedText = fc.oneof(
  fc.constant(""),
  fc.constant(" "),
  fc.constant(";;"),
  fc.constant("9 ; ; ; ; ; ; ;"),
  fc.array(fc.constantFrom("0", "1", "9", ":", "*", "/", ",", "-", ";", " ", "é", "☺", "​", "\t"), { minLength: 1, maxLength: 40 }).map((parts) => parts.join("")),
  fc.string({ minLength: 200, maxLength: 400 }),
);

describe("schedule model, property tests (#6173)", () => {
  it("parseClock answers null or a time of 0 to 23 hours and 0 to 59 minutes", () => {
    fc.assert(fc.property(fc.oneof(generatedText, fc.tuple(fc.integer({ min: -99, max: 999 }), fc.integer({ min: -99, max: 999 }))
      .map(([hour, minute]) => `${hour}:${minute}`)), (text) => {
      const parsed = parseClock(text);
      if (parsed === null) return;
      expect(parsed.hour, text).toBeGreaterThanOrEqual(0);
      expect(parsed.hour, text).toBeLessThanOrEqual(23);
      expect(parsed.minute, text).toBeGreaterThanOrEqual(0);
      expect(parsed.minute, text).toBeLessThanOrEqual(59);
      // A parsed time is exactly the time its text states. The text may be
      // written "1:10", which the parser accepts: the expected time is
      // normalized the same way, so the property never rejects a valid
      // single-digit hour the parser does read.
      const [writtenHour, writtenMinute] = text.trim().split(":") as [string, string];
      expect(`${String(parsed.hour).padStart(2, "0")}:${String(parsed.minute).padStart(2, "0")}`, text)
        .toBe(`${String(Number(writtenHour)).padStart(2, "0")}:${String(Number(writtenMinute)).padStart(2, "0")}`);
    }), { seed: 6173, numRuns: 100 });
  });

  it("normalizeTimes is idempotent, sorted, without repeats, each entry HH:MM", () => {
    fc.assert(fc.property(fc.array(generatedText, { maxLength: 12 }), (times) => {
      const once = normalizeTimes(times);
      for (const entry of once) {
        expect(entry).toMatch(HH_MM);
        expect(entry).toBe(normalizeTimes([entry])[0]);
      }
      expect([...once]).toEqual([...once].sort());
      expect(new Set(once).size).toBe(once.length);
      // Idempotent: normalizing again changes nothing.
      expect(normalizeTimes(once)).toEqual(once);
    }), { seed: 6173, numRuns: 100 });
  });

  it("cronToScheduleModel never throws on a generated string and answers null or a model", () => {
    fc.assert(fc.property(generatedText, (text) => {
      const model = cronToScheduleModel(text);
      if (model === null) return;
      expect(model.frequency, text).toBeDefined();
      expect(Array.isArray(model.times), text).toBe(true);
    }), { seed: 6173, numRuns: 200 });
  });

  it("every valid model builds an expression without undefined or NaN", () => {
    fc.assert(fc.property(validModels, (model) => {
      const built = scheduleModelToCron(model);
      if ("problem" in built) {
        expect(["noTime", "noDays", "badTime"]).toContain(built.problem);
        return;
      }
      expect(built.expression).not.toContain("undefined");
      expect(built.expression).not.toContain("NaN");
    }), { seed: 6173, numRuns: 100 });
  });

  it("a timed built expression reads back and its own second pass is stable", () => {
    fc.assert(fc.property(validModels, (model) => {
      const built = scheduleModelToCron(model);
      if ("problem" in built) return;
      // Only timed frequencies join several expressions with ";" in one
      // expression; hourly and every stand alone and always read back.
      if (model.frequency === "hourly" || model.frequency === "every") {
        expect(cronToScheduleModel(built.expression), built.expression).not.toBeNull();
        return;
      }
      // The first read-back must succeed: a parse that silently answers null
      // would otherwise skip every assertion below and pass unseen.
      const second = cronToScheduleModel(built.expression);
      expect(second, built.expression).not.toBeNull();
      // Stability is measured by the second pass, never against the origin:
      // seven days come back as daily, Monday to Friday as weekdays, the
      // last day of a year as 31, so the model itself may differ.
      const secondExpression = expressionOf(second as ScheduleModel);
      // Reparse the normalized output. Reading the original twice hides
      // a parser that consistently drops one more time on each round trip.
      const again = cronToScheduleModel(secondExpression);
      expect(again, secondExpression).not.toBeNull();
      expect(expressionOf(again as ScheduleModel), built.expression).toBe(secondExpression);
    }), {
      seed: 6173,
      numRuns: 100,
      // Three hours sharing a minute expose successive losses from a single hour list.
      examples: [[defaultScheduleModel({ frequency: "daily", times: ["01:10", "02:10", "03:10"] })]],
    });
  });

  it("a built expression with a default model never fails to read back as a model", () => {
    fc.assert(fc.property(validModels, (model) => {
      const value = defaultScheduleModel(model);
      const built = scheduleModelToCron(value);
      if ("problem" in built) return;
      expect(cronToScheduleModel(built.expression), built.expression).not.toBeNull();
    }), { seed: 6173, numRuns: 100 });
  });
});