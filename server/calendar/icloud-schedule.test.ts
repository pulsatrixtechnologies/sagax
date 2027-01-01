import { expect, it } from "vitest";
import { scheduleIntervals } from "./icloud-schedule.ts";

function read(body: string, from = "2026-03-01", to = "2026-03-20") {
  const window: [number, number] = [Date.parse(from), Date.parse(to)];
  const text = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:demo\n" + body + "\nEND:VEVENT\nEND:VCALENDAR";
  return [...scheduleIntervals(text, "UTC", window, window, () => true, () => { throw Error("incomplete"); })]
    .sort((a, b) => a.start - b.start);
}

it("uses a named zone behind a calendar vendor path", () => {
  const [item] = read("DTSTART;TZID=/vendor/calendar/2026/America/New_York:20260307T120000");
  expect(item.unknownZone).toBe(false);
  expect(item.start).toBe(Date.parse("2026-03-07T17:00Z"));
});

it.each([["P1D", 23], ["P1W", 167], ["P1DT2H", 25], ["PT24H", 24]] as const)("adds civil days before elapsed hours for %s", (duration, hours) => {
  const [item] = read("DTSTART;TZID=America/New_York:20260307T120000\nDURATION:" + duration);
  expect(item.end - item.start).toBe(hours * 3600000);
});

it("moves later instances into the window, respecting individual replacements", () => {
  const items = read(`DTSTART:20260301T090000Z
RRULE:FREQ=DAILY;COUNT=5
END:VEVENT
BEGIN:VEVENT
UID:demo
RECURRENCE-ID;RANGE=THISANDFUTURE:20260302T090000Z
DTSTART:20260302T110000Z
DURATION:PT1H
SUMMARY:Moved
END:VEVENT
BEGIN:VEVENT
UID:demo
RECURRENCE-ID:20260304T090000Z
DTSTART:20260304T090000Z
STATUS:CANCELLED`, "2026-03-03T10:30Z", "2026-03-06");
  expect(items.map(i => [new Date(i.start).toISOString(), i.end - i.start, i.event.summary])).toEqual([
    ["2026-03-03T11:00:00.000Z", 3600000, "Moved"],
    ["2026-03-05T11:00:00.000Z", 3600000, "Moved"],
  ]);
});

it("keeps a civil day through the extra hour, separately for each occurrence", () => {
  const items = read("DTSTART;TZID=America/New_York:20261031T120000\nDURATION:P1D\nRRULE:FREQ=DAILY;COUNT=2",
    "2026-11-01T16:30Z", "2026-11-03");
  expect(items.map(i => (i.end - i.start) / 3600000)).toEqual([25, 24]);
});

it("ends a moved range at a later range cancellation", () => {
  const items = read(`DTSTART:20260301T090000Z
RRULE:FREQ=DAILY;COUNT=6
END:VEVENT
BEGIN:VEVENT
UID:demo
RECURRENCE-ID;RANGE=THISANDFUTURE:20260302T090000Z
DTSTART:20260302T080000Z
END:VEVENT
BEGIN:VEVENT
UID:demo
RECURRENCE-ID;RANGE=THISANDFUTURE:20260304T090000Z
DTSTART:20260304T090000Z
STATUS:CANCELLED`);
  expect(items.map(i => new Date(i.start).getUTCHours())).toEqual([9, 8, 8]);
});

it.each([
  [";TZID=America/New_York:20260309T090000", "2026-03-16T13:00Z"],
  [";VALUE=DATE:20260307", "2026-03-14T00:00Z"],
])("moves a series in civil time across spring forward (%s)", (target, expected) => {
  const items = read(`DTSTART;TZID=America/New_York:20260307T090000
RRULE:FREQ=WEEKLY;COUNT=2
END:VEVENT
BEGIN:VEVENT
UID:demo
RECURRENCE-ID;TZID=America/New_York;RANGE=THISANDFUTURE:20260307T090000
DTSTART${target}`);
  expect(items.map(item => item.start)).toEqual([expect.any(Number), Date.parse(expected)]);
});

it("keeps single events after the range budget runs out", () => {
  const window: [number, number] = [Date.parse("2026-03-01"), Date.parse("2026-03-20")];
  const text = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:series
DTSTART:20260301T090000Z
RRULE:FREQ=DAILY
END:VEVENT
BEGIN:VEVENT
UID:series
RECURRENCE-ID;RANGE=THISANDFUTURE:20260302T090000Z
DTSTART:20260302T100000Z
END:VEVENT
BEGIN:VEVENT
UID:single
DTSTART:20260303T090000Z
END:VEVENT
END:VCALENDAR`;
  let incomplete = false;
  const items = [...scheduleIntervals(text, "UTC", window, window, () => false, () => { incomplete = true; })];
  expect(incomplete).toBe(true);
  expect(items.map(item => item.event.uid)).toContain("single");
});

it.each([
  ["090000", ";TZID=America/Toronto:20260307T090000", ":20260307T140000Z", "13:00"],
  ["090000", ":20260307T140000Z", ":20260307T140000Z", "13:00"],
  ["023000", ";TZID=America/Toronto:20260308T023000", ";TZID=America/Toronto:20260308T023000", "06:30"],
])("keeps the Toronto clock after a split at %s (%s)", (time, id, start, expected) => {
  const items = read(`DTSTART;TZID=America/Toronto:20260306T${time}
RRULE:FREQ=DAILY;COUNT=5
END:VEVENT
BEGIN:VEVENT
UID:demo
RECURRENCE-ID;RANGE=THISANDFUTURE${id}
DTSTART${start}`, "2026-03-09", "2026-03-11");
  expect(items.map(item => item.start)).toEqual(["09", "10"].map(day => Date.parse(`2026-03-${day}T${expected}Z`)));
});

// The split names the missing hour as an instant, the new start as a clock time.
it.each([
  ["Europe/Paris", "20260327T023000", "20260329T013000Z", "20260329T023000", "2026-03-30T00:30:00Z"],
  ["Europe/London", "20260327T013000", "20260329T013000Z", "20260329T013000", "2026-03-30T00:30:00Z"],
  ["America/Toronto", "20260306T020000", "20260308T060000Z", "20260308T020000", "2026-03-09T06:00:00Z"],
  // the new start is written as the clock showed it that day
  ["Europe/Paris", "20260327T023000", "20260329T013000Z", "20260329T033000", "2026-03-30T00:30:00Z"],
  ["America/Toronto", "20260306T020000", "20260308T060000Z", "20260308T010000", "2026-03-09T06:00:00Z"],
  // both in the series' zone, one of them as the clock showed it
  ["Europe/Paris", "20260327T023000", "20260329T033000", "20260329T023000", "2026-03-30T00:30:00Z"],
  ["Europe/Paris", "20260327T023000", "20260329T023000", "20260329T033000", "2026-03-30T00:30:00Z"],
  // midnight itself is missing: the instant falls on the day before
  ["America/Santiago", "20260904T003000", "20260906T033000Z", "20260906T003000", "2026-09-07T03:30:00Z"],
])("keeps the clock of a series split on its missing hour in %s", (zone, first, id, start, expected) => {
  const items = read(`DTSTART;TZID=${zone}:${first}
RRULE:FREQ=DAILY;COUNT=5
END:VEVENT
BEGIN:VEVENT
UID:demo
RECURRENCE-ID;RANGE=THISANDFUTURE${id.endsWith("Z") ? "" : `;TZID=${zone}`}:${id}
DTSTART;TZID=${zone}:${start}`, expected.slice(0, 10), new Date(Date.parse(expected) + 36e5).toISOString().slice(0, 16) + ":00Z");
  expect(items.map(item => item.start)).toEqual([Date.parse(expected)]);
});
