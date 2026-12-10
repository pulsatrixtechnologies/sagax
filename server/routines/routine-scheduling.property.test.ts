// #6173, family "schedules across a clock change": a daily time and a once
// instant read in a chosen zone must stay correct when the zone's clock
// moves. Each zone here changes twice a year, half at different times of the
// year and one (Australia/Sydney) in the opposite direction from the
// northern ones, so a fixed window of dates would miss the crossings.
// Generated inputs cover 2025 to 2032 in any of these zones.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { zonedParts } from "../../shared/zoned-time.ts";
import { nextOccurrence } from "./routine-scheduling.ts";

const ZONES = ["America/New_York", "Europe/Paris", "UTC", "Asia/Kolkata", "Australia/Sydney", "America/Sao_Paulo"];
const DAY_MS = 24 * 60 * 60_000;
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

const zone = fc.constantFrom(...ZONES);
const time = fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
  .map(([h, m]) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
const weekdays = fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 });
const after = fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2032, 11, 31, 23, 59) });

/** Minutes of the wall clock a schedule asks for, from its "HH:MM". */
function askedMinutes(hhmm: string): number {
  const [hour, minute] = hhmm.split(":").map(Number);
  return hour * 60 + minute;
}
/** Minutes of a wall clock reading, in the zone. */
function shownMinutes(at: number, tz: string): number {
  const p = zonedParts(at, tz);
  return p.hour * 60 + p.minute;
}

describe("nextOccurrence across a clock change (#6173)", () => {
  it("a daily time lands after `after`, within 8 days, on an allowed weekday, at the asked time except in a spring-forward gap", () => {
    fc.assert(
      fc.property(time, weekdays, zone, after, (hhmm, days, tz, from) => {
        const schedule = { type: "daily" as const, time: hhmm, weekdays: days };
        const result = nextOccurrence(schedule, from, tz);
        expect(typeof result).toBe("number");
        expect(result!).toBeGreaterThan(from);
        expect(result! - from).toBeLessThanOrEqual(8 * DAY_MS);
        expect(days).toContain(zonedParts(result!, tz).weekday);
        if (shownMinutes(result!, tz) === askedMinutes(hhmm)) return true;
        // Only a spring-forward gap moves the wall time: the asked minute
        // does not exist that day, and the run lands one hour later.
        expect(shownMinutes(result!, tz)).toBeGreaterThan(askedMinutes(hhmm));
        return true;
      }),
      { numRuns: 300 },
    );
  });

  it("with every weekday allowed a daily time always exists", () => {
    fc.assert(
      fc.property(time, zone, after, (hhmm, tz, from) => {
        const result = nextOccurrence({ type: "daily" as const, time: hhmm, weekdays: ALL_DAYS }, from, tz);
        expect(typeof result).toBe("number");
        expect(result!).toBeGreaterThan(from);
      }),
      { numRuns: 300 },
    );
  });

  it("a daily time with the allowed days only returns null when no allowed day falls within 8 days, and a date otherwise", () => {
    fc.assert(
      fc.property(time, weekdays, zone, after, (hhmm, days, tz, from) => {
        const schedule = { type: "daily" as const, time: hhmm, weekdays: days };
        const result = nextOccurrence(schedule, from, tz);
        const local = zonedParts(from, tz);
        const allowedWithinWeek = Array.from({ length: 8 }, (_, offset) =>
          new Date(Date.UTC(local.year, local.month - 1, local.day + offset)).getUTCDay()).some((day) => days.includes(day));
        // null only when no allowed weekday starts within the next 8 local
        // days; any allowed weekday does, so it always finds a date.
        expect(result !== null).toBe(allowedWithinWeek);
        return true;
      }),
      { numRuns: 300 },
    );
  });

  it("a daily time repeats: the occurrence after a found one is within 8 days again and never earlier", () => {
    fc.assert(
      fc.property(time, weekdays, zone, after, (hhmm, days, tz, from) => {
        const schedule = { type: "daily" as const, time: hhmm, weekdays: days };
        const first = nextOccurrence(schedule, from, tz);
        if (first === null) return true;
        const second = nextOccurrence(schedule, first, tz);
        expect(typeof second).toBe("number");
        expect(second!).toBeGreaterThan(first);
        expect(second! - first).toBeLessThanOrEqual(8 * DAY_MS);
        expect(days).toContain(zonedParts(second!, tz).weekday);
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it("a once schedule runs at `at` only when `at` is after `after`, in any zone", () => {
    fc.assert(
      fc.property(after, zone, fc.integer({ min: -3 * DAY_MS, max: 3 * DAY_MS }), (at, tz, shift) => {
        const stamp = at + shift;
        const result = nextOccurrence({ type: "once" as const, at: stamp }, at, tz);
        expect(result).toBe(shift > 0 ? stamp : null);
        return true;
      }),
      { numRuns: 200 },
    );
  });
});