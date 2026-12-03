import { Cron, scheduledJobs } from "croner";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCronRunPreview, normalizeCronSchedule, nextCronRuns, type RoutineCronSchedule } from "./routine-schedule.ts";

const schedule = (expression: string, timeZone = "UTC"): RoutineCronSchedule => ({ type: "cron", expression, timeZone });
const runs = (expression: string, after: string, count = 3, timeZone = "UTC") =>
  nextCronRuns(schedule(expression, timeZone), Date.parse(after), count).map(at => new Date(at).toISOString());

afterEach(() => vi.restoreAllMocks());

describe("cron date calculator", () => {
  it("normalizes five fields and preserves the explicitly chosen timezone", () => {
    expect(normalizeCronSchedule(schedule("  0  9\t1 * *  ", " Asia/Kolkata "))).toEqual(schedule("0 9 1 * *", "Asia/Kolkata"));
    expect(runs("0 9 1 * *", "2026-09-13T12:00:00Z", 3, "Asia/Kolkata")).toEqual([
      "2026-10-01T03:30:00.000Z", "2026-11-01T03:30:00.000Z", "2026-12-01T03:30:00.000Z",
    ]);
  });

  it("calculates hourly, daily, weekday and annual work strictly after the cursor", () => {
    expect(runs("0 * * * *", "2026-09-13T12:00:00Z", 2)).toEqual(["2026-09-13T13:00:00.000Z", "2026-09-13T14:00:00.000Z"]);
    expect(runs("15 9 * * *", "2026-09-13T09:14:59.999Z", 2)).toEqual(["2026-09-13T09:15:00.000Z", "2026-09-14T09:15:00.000Z"]);
    expect(runs("0 9 * * MON-FRI", "2026-09-11T09:00:00Z", 2)).toEqual(["2026-09-14T09:00:00.000Z", "2026-09-15T09:00:00.000Z"]);
    expect(runs("0 0 1 1 *", "2026-12-31T23:59:00Z", 2)).toEqual(["2027-01-01T00:00:00.000Z", "2028-01-01T00:00:00.000Z"]);
  });

  it("skips missing month dates and finds leap days without rolling into another month", () => {
    expect(runs("0 9 31 * *", "2026-01-31T09:00:00Z", 3)).toEqual([
      "2026-03-31T09:00:00.000Z", "2026-05-31T09:00:00.000Z", "2026-07-31T09:00:00.000Z",
    ]);
    expect(runs("0 9 29 2 *", "2025-01-01T00:00:00Z", 2)).toEqual(["2028-02-29T09:00:00.000Z", "2032-02-29T09:00:00.000Z"]);
  });

  it("supports last day, last weekday and nth weekday calendar patterns", () => {
    expect(runs("0 9 L * *", "2026-02-01T00:00:00Z", 2)).toEqual(["2026-02-28T09:00:00.000Z", "2026-03-31T09:00:00.000Z"]);
    expect(runs("0 9 LW * *", "2026-05-01T00:00:00Z", 1)).toEqual(["2026-05-29T09:00:00.000Z"]);
    expect(runs("0 9 * * MON#2", "2026-09-01T00:00:00Z", 2)).toEqual(["2026-09-14T09:00:00.000Z", "2026-10-12T09:00:00.000Z"]);
  });

  it("uses normal cron OR semantics when both day-of-month and weekday are specified", () => {
    expect(runs("0 9 1 * MON", "2026-09-30T23:59:00Z", 2)).toEqual(["2026-10-01T09:00:00.000Z", "2026-10-05T09:00:00.000Z"]);
  });

  it("a fixed-time job in a spring DST gap runs at the first valid time after the gap", () => {
    // America/New_York springs forward 2026-03-08 02:00 → 03:00. Croner 11 runs
    // 02:30 at 03:00 EDT (07:00Z); 10.x delayed by the gap length (03:30 / 07:30Z).
    expect(runs("30 2 * * *", "2026-03-07T00:00:00Z", 3, "America/New_York")).toEqual([
      "2026-03-07T07:30:00.000Z", "2026-03-08T07:00:00.000Z", "2026-03-09T06:30:00.000Z",
    ]);
  });

  it("a fixed-time job in a fall-back overlap runs once at the first occurrence; an interval job runs both", () => {
    expect(runs("30 1 * * *", "2026-10-31T00:00:00Z", 3, "America/New_York")).toEqual([
      "2026-10-31T05:30:00.000Z", "2026-11-01T05:30:00.000Z", "2026-11-02T06:30:00.000Z",
    ]);
    expect(runs("30 1 * * *", "2026-11-01T05:45:00Z", 1, "America/New_York")).toEqual(["2026-11-02T06:30:00.000Z"]);
    expect(runs("30 1 * * *", "2026-11-01T06:05:00Z", 1, "America/New_York")).toEqual(["2026-11-02T06:30:00.000Z"]);
    // Every-minute is an interval job: after the second 01:05 it keeps the second hour.
    expect(runs("* * * * *", "2026-11-01T06:05:00Z", 2, "America/New_York")).toEqual([
      "2026-11-01T06:06:00.000Z", "2026-11-01T06:07:00.000Z",
    ]);
  });

  it("only expands past a repeated clock time as far as the preview needs", () => {
    const calculate = vi.spyOn(Cron.prototype, "nextRuns");
    expect(runs("30 1 * * *", "2026-11-01T06:05:00Z", 1, "America/New_York")).toEqual(["2026-11-02T06:30:00.000Z"]);
    // Croner 11 returns the next fixed-time run on the first ask (no past candidate to discard).
    expect(calculate.mock.calls.map(call => call[0])).toEqual([1]);
  });

  it.each(["@monthly", "0 0 9 1 * *", "0 0 9 1 * * 2027", "0 9 * *", "0 9 * * * @daily", "*".repeat(300)])("rejects non-five-field expression %s", expression => {
    expect(() => normalizeCronSchedule(schedule(expression))).toThrow(/five fields/);
  });

  it.each(["60 9 * * *", "0 24 * * *", "0 9 32 * *", "0 9 * 13 *", "0 9 * * 8", "*/0 * * * *"])("rejects malformed expression %s", expression => {
    expect(() => normalizeCronSchedule(schedule(expression))).toThrow(/Invalid cron expression/);
  });

  it.each(["", "+05:30", "Mars/Olympus", "Asia/Kolkata/Unknown"])("rejects invalid or ambiguous zone %s", timeZone => {
    expect(() => normalizeCronSchedule(schedule("0 9 1 * *", timeZone))).toThrow(/IANA timezone/);
  });

  it("rejects impossible or exhausted schedules instead of recording a permanently idle routine", () => {
    expect(() => normalizeCronSchedule(schedule("0 9 31 2 *"))).toThrow(/no future runs/);
    expect(() => normalizeCronSchedule(schedule("0 9 31 4 *"))).toThrow(/no future runs/);
    expect(() => normalizeCronSchedule(schedule("0 0 1 1 *"), Date.parse("3000-01-01T00:00:00Z"))).toThrow(/no future runs/);
  });

  it.each(["endsAt", "startAt", "weekdays", "window"])("does not silently discard an unsupported cron restriction: %s", key => {
    expect(() => normalizeCronSchedule({ ...schedule("0 9 1 * *"), [key]: 123 })).toThrow(/not supported/);
  });

  it("bounds preview input and creates no timers or hidden scheduled jobs", () => {
    const timeout = vi.spyOn(globalThis, "setTimeout");
    const interval = vi.spyOn(globalThis, "setInterval");
    const before = [...scheduledJobs];
    const value = normalizeCronSchedule(schedule("0 9 1 * *"));
    expect(nextCronRuns(value, Date.now(), 3)).toHaveLength(3);
    expect(timeout).not.toHaveBeenCalled(); expect(interval).not.toHaveBeenCalled();
    expect(scheduledJobs).toEqual(before);
    for (const count of [0, -1, 1001, 1.5, Infinity]) expect(() => nextCronRuns(value, Date.now(), count)).toThrow(/1 and 1000/);
    expect(() => nextCronRuns(value, NaN, 3)).toThrow(/preview date/);
  });

  it("reuses one calculator across many preview calls", () => {
    const value = normalizeCronSchedule(schedule("* * * * *", "UTC"));
    const preview = createCronRunPreview(value);
    const after = Date.parse("2026-10-01T00:00:00Z");
    expect(preview(after - 1, 1)).toEqual([after]);
    expect(preview(after, 2)).toEqual([after + 60_000, after + 120_000]);
    expect(() => preview(after, 0)).toThrow(/1 and 1000/);
  });
});

describe("daily schedules across clock changes", () => {
  const changes = fc.constantFrom(
    { zone: "America/New_York", spring: "2026-03-08T07:00:00Z", fall: "2026-11-01T06:00:00Z", gapHour: 2, foldHour: 1, shiftMinutes: 60 },
    { zone: "Europe/Berlin", spring: "2026-03-29T01:00:00Z", fall: "2026-10-25T01:00:00Z", gapHour: 2, foldHour: 2, shiftMinutes: 60 },
    { zone: "Australia/Lord_Howe", spring: "2026-10-03T15:30:00Z", fall: "2026-04-04T15:00:00Z", gapHour: 2, foldHour: 1, shiftMinutes: 30 },
  );
  const minute = fc.integer({ min: 0, max: 59 });
  const minuteMs = 60_000;
  const dayMs = 24 * 60 * minuteMs;

  it("runs every fixed time skipped by a spring jump at the first valid instant", () => {
    fc.assert(fc.property(changes, minute, ({ zone, spring, gapHour, shiftMinutes }, offset) => {
      const change = Date.parse(spring);
      const localMinute = offset % shiftMinutes;
      const preview = createCronRunPreview(schedule(localMinute + " " + gapHour + " * * *", zone));
      const before = change - dayMs + localMinute * minuteMs;
      const after = change + dayMs + (localMinute - shiftMinutes) * minuteMs;
      expect(preview(before - 1, 3)).toEqual([before, change, after]);
      expect(preview(change, 1)).toEqual([after]);
    }), { seed: 6153, numRuns: 60 });
  });

  it("runs every repeated fixed time once and resumes after a cursor anywhere in the fold", () => {
    fc.assert(fc.property(changes, minute, minute, ({ zone, fall, foldHour, shiftMinutes }, offset, cursor) => {
      const change = Date.parse(fall);
      const offsetInFold = offset % shiftMinutes;
      const localMinute = 60 - shiftMinutes + offsetInFold;
      const first = change + (offsetInFold - shiftMinutes) * minuteMs;
      const after = first + dayMs + shiftMinutes * minuteMs;
      const preview = createCronRunPreview(schedule(localMinute + " " + foldHour + " * * *", zone));
      expect(preview(first - dayMs - 1, 3)).toEqual([first - dayMs, first, after]);
      expect(preview(first, 1)).toEqual([after]);
      expect(preview(change - 1, 1)).toEqual([after]);
      expect(preview(change + (cursor % shiftMinutes) * minuteMs, 1)).toEqual([after]);
    }), { seed: 6153, numRuns: 60 });
  });

  it("runs an interval schedule through both occurrences of the repeated times", () => {
    fc.assert(fc.property(changes, minute, ({ zone, fall, foldHour, shiftMinutes }, offset) => {
      const offsetInFold = offset % (shiftMinutes - 1);
      const localMinute = 60 - shiftMinutes + offsetInFold;
      const second = Date.parse(fall) + offsetInFold * minuteMs;
      const first = second - shiftMinutes * minuteMs;
      const preview = createCronRunPreview(schedule(localMinute + "," + (localMinute + 1) + " " + foldHour + " * * *", zone));
      expect(preview(first - 1, 4)).toEqual([first, first + minuteMs, second, second + minuteMs]);
    }), { seed: 6153, numRuns: 60 });
  });

  it("runs two distinct schedules that meet at the end of a spring gap once", () => {
    fc.assert(fc.property(changes, minute, minute, ({ zone, spring, gapHour, shiftMinutes }, offset, spread) => {
      const change = Date.parse(spring);
      const firstMinute = offset % shiftMinutes;
      const secondMinute = (firstMinute + 1 + spread % (shiftMinutes - 1)) % shiftMinutes;
      const minutes = [firstMinute, secondMinute].sort((a, b) => a - b);
      const expression = minutes.map(localMinute => localMinute + " " + gapHour + " * * *").join("; ");
      const before = minutes.map(localMinute => change - dayMs + localMinute * minuteMs);
      const after = minutes.map(localMinute => change + dayMs + (localMinute - shiftMinutes) * minuteMs);
      const preview = createCronRunPreview(schedule(expression, zone));
      expect(preview(before[0]! - 1, 5)).toEqual([...before, change, ...after]);
    }), { seed: 6153, numRuns: 60 });
  });
});

describe("several expressions in one schedule (2026-10-29)", () => {
  const after = Date.parse("2026-10-29T00:00:00Z");
  it("merges their runs in order and runs a shared instant once", () => {
    const schedule = normalizeCronSchedule({ type: "cron", expression: "30 12 * * *;15 8 * * *; 30 12 * * *", timeZone: "UTC" }, after);
    expect(schedule.expression).toBe("30 12 * * *; 15 8 * * *");
    expect(nextCronRuns(schedule, after, 4).map((at) => new Date(at).toISOString())).toEqual([
      "2026-10-29T08:15:00.000Z", "2026-10-29T12:30:00.000Z", "2026-10-30T08:15:00.000Z", "2026-10-30T12:30:00.000Z",
    ]);
  });

  it("validates every expression and caps how many", () => {
    expect(() => normalizeCronSchedule({ type: "cron", expression: "15 8 * * *; nope", timeZone: "UTC" }, after)).toThrow();
    const many = Array.from({ length: 25 }, (_, minute) => `${minute} 8 * * *`).join("; ");
    expect(() => normalizeCronSchedule({ type: "cron", expression: many, timeZone: "UTC" }, after)).toThrow();
  });
});
