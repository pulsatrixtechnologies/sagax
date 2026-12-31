// The calendar poller's iCalendar reader: time zones, recurrences,
// exceptions and overrides.
import { describe, expect, it, vi } from "vitest";

import { instancesBetween, parseIcs, wallToUtc, zoneFor } from "./ics.ts";

const cal = (...lines: string[]) => ["BEGIN:VCALENDAR", ...lines, "END:VCALENDAR"].join("\r\n");
const at = (iso: string) => Date.parse(iso);

describe("ics", () => {
  it("converts zoned wall-clock times across daylight saving time", () => {
    expect(new Date(wallToUtc({ year: 2026, month: 10, day: 30, hour: 9, minute: 0, second: 0 }, "America/Toronto")).toISOString()).toBe("2026-10-30T13:00:00.000Z");
    expect(new Date(wallToUtc({ year: 2026, month: 11, day: 2, hour: 9, minute: 0, second: 0 }, "America/Toronto")).toISOString()).toBe("2026-11-02T14:00:00.000Z");
    expect(zoneFor("Eastern Standard Time")).toBe("America/New_York");
    expect(zoneFor("Not/AZone")).toBe("UTC");
  });

  it("expands a weekly series in local time, minus exceptions and moved instances", () => {
    const events = parseIcs(cal(
      "BEGIN:VEVENT", "UID:s1", "DTSTART;TZID=America/Toronto:20261026T090000", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6", "EXDATE;TZID=America/Toronto:20261028T090000", "SUMMARY:Sync", "END:VEVENT",
      "BEGIN:VEVENT", "UID:s1", "RECURRENCE-ID;TZID=America/Toronto:20261102T090000", "DTSTART;TZID=America/Toronto:20261102T113000", "SUMMARY:Sync (moved)", "END:VEVENT",
    ));
    const starts = instancesBetween(events, at("2026-10-20T00:00:00Z"), at("2026-11-30T00:00:00Z")).map((instance) => `${new Date(instance.start).toISOString()} ${instance.event.summary}`);
    expect(starts).toEqual([
      "2026-10-26T13:00:00.000Z Sync",
      "2026-11-02T16:30:00.000Z Sync (moved)",
      "2026-11-04T14:00:00.000Z Sync",
      "2026-11-09T14:00:00.000Z Sync",
      "2026-11-11T14:00:00.000Z Sync",
    ]);
  });

  it("handles daily, monthly, UNTIL, cancelled and all-day events", () => {
    const events = parseIcs(cal(
      "BEGIN:VEVENT", "UID:d", "DTSTART:20261014T120000Z", "RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261020T000000Z", "SUMMARY:Every other day", "END:VEVENT",
      "BEGIN:VEVENT", "UID:m", "DTSTART:20260131T150000Z", "RRULE:FREQ=MONTHLY", "SUMMARY:Month end", "END:VEVENT",
      "BEGIN:VEVENT", "UID:c", "DTSTART:20261016T150000Z", "STATUS:CANCELLED", "SUMMARY:Cancelled", "END:VEVENT",
      "BEGIN:VEVENT", "UID:a", "DTSTART;VALUE=DATE:20261016", "SUMMARY:Holiday", "END:VEVENT",
    ));
    const list = instancesBetween(events, at("2026-10-01T00:00:00Z"), at("2026-12-31T23:59:59Z")).map((instance) => `${instance.event.uid}@${new Date(instance.start).toISOString().slice(0, 10)}`);
    expect(list).toEqual(["d@2026-10-14", "d@2026-10-16", "d@2026-10-18", "m@2026-10-31", "m@2026-12-31"]);
  });

  it("reads escaped text and folded lines, and ignores alarms", () => {
    const [event] = parseIcs(cal("BEGIN:VEVENT", "UID:x", "DTSTART:20261016T150000Z", "SUMMARY:Plan\\, review\\; ship", "DESCRIPTION:line one\\nline", " two", "BEGIN:VALARM", "SUMMARY:alarm", "END:VALARM", "END:VEVENT"));
    expect(event).toMatchObject({ summary: "Plan, review; ship", description: "line one\nlinetwo" });
  });
});

describe("recurrence limits", () => {
  const first = at("2026-03-03T15:00:00Z");
  const day = 86_400_000;
  const series = (rule: string) => ["BEGIN:VEVENT", "UID:series", "DTSTART:20260303T150000Z", `RRULE:${rule}`, "END:VEVENT"];

  it.each(["BYDAY=MO;", "BYDAY=MO,", "INTERVAL=0", "COUNT=2;UNTIL=20260310", "BYDAY=1MO", "BYDAY="])(
    "preserves ordinary weekly occurrences for %s", (part) => {
      const events = parseIcs(cal(...series("FREQ=WEEKLY;" + part)));
      const offset = part.includes("MO") ? 6 : 0;
      expect(instancesBetween(events, first, first + 13 * day).map(({ start }) => start))
        .toEqual([first + offset * day, first + (offset + 7) * day]);
    },
  );

  it.each(["DAILY", "WEEKLY", "WEEKLY;BYDAY=MO,TU,WE,TH,FR", "MONTHLY", "YEARLY"])("shows every old %s series", (freq) => {
    const events = parseIcs(cal(...Array.from({ length: 500 }, (_, i) => [
      "BEGIN:VEVENT", `UID:s${i}`, "DTSTART:20060303T150000Z", `RRULE:FREQ=${freq}${i % 2 ? ";COUNT=8000" : ""}`, "END:VEVENT",
    ]).flat()));
    const start = freq === "WEEKLY" ? first + 3 * day : first;
    expect(instancesBetween(events, start, start)).toHaveLength(500);
  });

  it("skips missing month ends when counting before the window", () => {
    const events = parseIcs(cal("BEGIN:VEVENT", "UID:monthly", "DTSTART:20260131T150000Z",
      "RRULE:FREQ=MONTHLY;COUNT=4", "END:VEVENT"));
    const july = at("2026-07-31T15:00:00Z");
    expect(instancesBetween(events, july, july + 40 * day).map(({ start }) => start)).toEqual([july]);
  });

  it("counts the partial first week and excluded dates before the requested window", () => {
    const events = parseIcs(cal("BEGIN:VEVENT", "UID:weekly", "DTSTART:20260303T150000Z",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,TU;COUNT=7", "EXDATE:20260309T150000Z", "END:VEVENT"));
    expect(instancesBetween(events, first + 20 * day, first + 40 * day).map(({ start }) => start))
      .toEqual([first + 20 * day, first + 21 * day]);
  });

  it("counts each weekday once", () => {
    const events = parseIcs(cal(...series("FREQ=WEEKLY;BYDAY=TU,TU,TH;COUNT=3")));
    expect(instancesBetween(events, first, first + 10 * day).map(({ start }) => start))
      .toEqual([first, first + 2 * day, first + 7 * day]);
  });

  it("discards the whole series on overflow and logs only a count", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const events = parseIcs(cal(...series("FREQ=DAILY"),
        ...series("FREQ=WEEKLY;BYDAY=" + "TU,".repeat(100_000) + "TU"),
        "BEGIN:VEVENT", "UID:single", "DTSTART:20260303T150000Z", "END:VEVENT"));
      expect(instancesBetween(events, first, first + 6000 * day).map(({ event }) => event.uid)).toEqual(["single"]);
      expect(warn).toHaveBeenCalledWith(expect.any(String), 2);
      expect(JSON.stringify(warn.mock.calls)).not.toContain("TU,");
    } finally {
      warn.mockRestore();
    }
  });
});
