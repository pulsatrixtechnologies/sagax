import { zonedParts } from "../../shared/zoned-time.ts";
import { dayRule, durationMs } from "./ics-invitations.ts";
import { recurrenceRule } from "./ics-recurrence.ts";
import { knownZone, parseDateValue, parseIcs, wallToUtc, type IcsEvent, type Property } from "./ics.ts";

export const DAY = 86_400_000;

// DATE values are civil days. Store them on a separate UTC axis so no
// conversion to or from a missing local midnight can change their date.
function dateValue(prop: Property, zone: string) {
  return parseDateValue(prop, prop.value.length === 8 ? "UTC" : zone)?.utc;
}

/** A plain date ends a timed series with that whole day, in the series' zone. */
function untilValue(value: string, allDay: boolean, tz: string) {
  const at = dateValue({ name: "UNTIL", params: {}, value }, tz);
  if (at === undefined || allDay || value.length !== 8) return at;
  const next = new Date(at + DAY);
  return wallToUtc({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour: 0, minute: 0, second: 0 }, tz) - 1;
}

function timing(event: IcsEvent, zone: string) {
  const props = event.source!.properties;
  const tz = event.allDay ? "UTC" : event.local!.zone;
  const first = wallToUtc(event.local!.parts, tz);
  const end = props.find(p => p.name === "DTEND");
  const length = end ? undefined : props.find(p => p.name === "DURATION");
  const duration = end ? (dateValue(end, zone) ?? NaN) - first
    : length ? durationMs(length.value) : event.allDay ? DAY : 0;
  const unit = length && /^\+?P(\d+)([WD])/i.exec(length.value.trim());
  const civil = unit ? Number(unit[1]) * (unit[2]!.toUpperCase() === "W" ? 7 : 1) : 0;
  // RFC 5545: days and weeks advance the local date before elapsed hours.
  const finish = (start: number) => {
    if (!civil || tz === "UTC") return start + duration;
    const wall = zonedParts(start, tz);
    return wallToUtc({ ...wall, day: wall.day + civil, second: new Date(start).getUTCSeconds() }, tz)
      + (duration - civil * DAY);
  };
  return { first, duration, finish };
}

function occurrences(event: IcsEvent, from: number, to: number, zone: string, spend: () => boolean,
  incomplete: () => void, effective = event, anchor?: number) {
  const props = event.source!.properties;
  const get = (name: string) => props.find(p => p.name === name);
  const local = event.local!;
  const tz = event.allDay ? "UTC" : local.zone;
  const base = local.parts;
  const { first: replacement, duration, finish } = timing(effective, zone);
  const first = wallToUtc(base, tz);
  if (!Number.isSafeInteger(duration) || duration < 0) { incomplete(); return []; }

  // Elapsed time only bounds the search. Apply the move on civil clocks,
  // including the UTC date axis when the replacement becomes all-day.
  const shift = anchor === undefined ? 0 : replacement - anchor;
  let target = effective.allDay ? "UTC" : effective.local!.zone;
  const civil = (at: number) => wallToUtc({ ...zonedParts(at, tz), second: new Date(at).getUTCSeconds() }, "UTC");
  let delta = 0;
  if (anchor !== undefined) {
    const fields = effective.source!.properties;
    // A Z suffix encodes an instant, unlike an explicit change of TZID.
    const zulu = fields.find(p => p.name === "DTSTART")!.value.trim().endsWith("Z");
    if (zulu) target = tz;
    // A missing spring hour cannot round-trip through an instant: the moved
    // occurrence keeps the time the file writes, or else the series' own.
    const id = parseDateValue(fields.find(p => p.name === "RECURRENCE-ID")!, zone);
    const day = zonedParts(anchor, tz);
    // Where midnight is the missing hour, the instant falls on the day before.
    const own = [0, 1].map(next => ({ ...base, year: day.year, month: day.month, day: day.day + next }))
      .find(wall => wallToUtc(wall, tz) === anchor);
    const written = id?.zone === tz && id.wall ? id.wall : own;
    const source = written ? wallToUtc(written, "UTC") : civil(anchor);
    // The same instant on both sides moves nothing, unless the file writes
    // two clock times for it: then the person chose the second one.
    const wrote = id?.zone === tz && id.wall !== undefined;
    delta = replacement === anchor && (zulu || (target === tz && !wrote)) ? 0
      : (zulu ? civil(replacement) : wallToUtc(effective.local!.parts, "UTC")) - source;
  }
  const starts = new Map<number, number | undefined>();
  if (!event.rrule || event.recurrenceId !== undefined) starts.set(first, wallToUtc(base, "UTC"));
  else {
    const rule = recurrenceRule(event.rrule);
    const dayZero = Math.floor(wallToUtc(base, "UTC") / DAY);
    const on = rule && dayRule(rule, dayZero);
    const cutoff = rule?.get("UNTIL");
    const until = cutoff ? untilValue(cutoff, event.allDay, tz) : Infinity;
    if (!on || until === undefined) { incomplete(); starts.set(first, wallToUtc(base, "UTC")); }
    else {
      let left = Number(rule?.get("COUNT") ?? Infinity);
      const near = Math.max(dayZero, Math.floor((from - shift - duration) / DAY) - 2);
      const last = Math.floor(Math.min(to - shift, until) / DAY) + 2;
      // COUNT includes occurrences before the window and before exclusions.
      for (let day = left === Infinity ? near : dayZero; day <= last && left > 0; day++) {
        if (!spend()) { incomplete(); break; }
        if (!on(day)) continue;
        left--;
        if (day < near) continue;
        const date = new Date(day * DAY);
        const wall = { ...base, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
        const start = wallToUtc(wall, tz);
        if (start <= until) starts.set(start, anchor === undefined ? undefined : wallToUtc(wall, "UTC"));
      }
    }
  }
  for (const kind of ["RDATE", "EXDATE"]) {
    for (const prop of props) {
      if (prop.name !== kind) continue;
      for (const value of prop.value.split(",")) {
        if (!spend()) { incomplete(); return []; }
        const at = dateValue({ ...prop, value }, zone);
        if (at === undefined) incomplete();
        else if (kind === "RDATE") { if (!starts.has(at)) starts.set(at, undefined); }
        else starts.delete(at);
      }
    }
  }
  if (get("EXRULE")) incomplete();
  return [...starts].map(([original, wall]) => {
    const moved = anchor === undefined ? undefined : (wall ?? civil(original)) + delta;
    const start = moved === undefined ? original : wallToUtc({
      ...zonedParts(moved, "UTC"), second: new Date(moved).getUTCSeconds(),
    }, target);
    return { original, start, end: finish(start) };
  })
    .filter(({ start, end }) => start < to && (start >= from || end > from));
}

export function* scheduleIntervals(text: string, zone: string, timed: [number, number], days: [number, number],
  spend: () => boolean, incomplete: () => void) {
  const events = parseIcs(text, true, zone);
  if (text.match(/^BEGIN:VEVENT\r?$/gim)?.length !== events.length && text.trim()) incomplete();
  const ranges = new Map<string, { at: number; event: IcsEvent }[]>();
  const replaced = new Map<string, Set<number>>();
  for (const event of events) {
    const id = event.source!.properties.find(p => p.name === "RECURRENCE-ID");
    if (!id) continue;
    const at = dateValue(id, zone);
    if (at === undefined) { incomplete(); continue; }
    if (id.params.RANGE?.toUpperCase() === "THISANDFUTURE") {
      if (!ranges.has(event.uid)) ranges.set(event.uid, []);
      ranges.get(event.uid)!.push({ at, event });
    }
    if (!replaced.has(event.uid)) replaced.set(event.uid, new Set());
    replaced.get(event.uid)!.add(at);
  }
  for (const master of events) {
    if (master.status === "CANCELLED") continue;
    // Split by the original recurrence ids. Each segment searches the window
    // shifted back by its own delta, so moved-in dates are not lost.
    const changes = master.recurrenceId === undefined ? ranges.get(master.uid) ?? [] : [];
    changes.sort((a, b) => a.at - b.at);
    for (let i = -1; i < changes.length; i++) {
      if (i >= 0 && !spend()) { incomplete(); break; }
      const change = changes[i];
      const event = change?.event ?? master;
      if (event.status === "CANCELLED") continue;
      const [from, to] = event.allDay ? days : timed;
      const shift = change ? timing(event, zone).first - change.at : 0;
      const upper = changes[i + 1]?.at ?? Infinity;
      if (change && change.at + shift >= to) continue;
      const unknownZone = !event.allDay && event.source!.properties.some(p =>
        /^(?:DTSTART|DTEND)$/.test(p.name) && !p.value.endsWith("Z") && p.params.TZID && !knownZone(p.params.TZID));
      for (const { original, start, end } of occurrences(master, from, to, zone, spend, incomplete, event, change?.at)) {
        if (original >= upper || (change && original <= change.at)) continue;
        if (master.recurrenceId === undefined && replaced.get(master.uid)?.has(original)) continue;
        yield { event, unknownZone, start, end };
      }
    }
  }
}
