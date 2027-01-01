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

function occurrences(event: IcsEvent, from: number, to: number, zone: string, spend: () => boolean,
  incomplete: () => void) {
  const props = event.source!.properties;
  const get = (name: string) => props.find(p => p.name === name);
  const local = event.local!;
  const tz = event.allDay ? "UTC" : local.zone;
  const base = local.parts;
  const first = wallToUtc(base, tz);
  const end = get("DTEND"), length = get("DURATION");
  const duration = end ? (dateValue(end, zone) ?? NaN) - first
    : length ? durationMs(length.value) : event.allDay ? DAY : 0;
  if (!Number.isSafeInteger(duration) || duration < 0) { incomplete(); return []; }

  const starts = new Set<number>();
  if (!event.rrule || event.recurrenceId !== undefined) starts.add(first);
  else {
    const rule = recurrenceRule(event.rrule);
    const dayZero = Math.floor(wallToUtc(base, "UTC") / DAY);
    const on = rule && dayRule(rule, dayZero);
    const cutoff = rule?.get("UNTIL");
    const until = cutoff ? untilValue(cutoff, event.allDay, tz) : Infinity;
    if (!on || until === undefined) { incomplete(); starts.add(first); }
    else {
      let left = Number(rule?.get("COUNT") ?? Infinity);
      const near = Math.max(dayZero, Math.floor((from - duration) / DAY) - 1);
      const last = Math.floor(Math.min(to, until) / DAY) + 1;
      // COUNT includes occurrences before the window and before exclusions.
      for (let day = left === Infinity ? near : dayZero; day <= last && left > 0; day++) {
        if (!spend()) { incomplete(); break; }
        if (!on(day)) continue;
        left--;
        if (day < near) continue;
        const date = new Date(day * DAY);
        const start = wallToUtc({ ...base, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }, tz);
        if (start <= until) starts.add(start);
      }
    }
  }
  for (const kind of ["RDATE", "EXDATE"]) {
    for (const prop of props) {
      if (prop.name !== kind) continue;
      for (const value of prop.value.split(",")) {
        const at = dateValue({ ...prop, value }, zone);
        if (at === undefined) incomplete();
        else if (kind === "RDATE") starts.add(at);
        else starts.delete(at);
      }
    }
  }
  if (get("EXRULE")) incomplete();
  return [...starts].filter(start => start < to && (start >= from || start + duration > from))
    .map(start => ({ start, end: start + duration }));
}

export function* scheduleIntervals(text: string, zone: string, timed: [number, number], days: [number, number],
  spend: () => boolean, incomplete: () => void) {
  const events = parseIcs(text, true, zone);
  if (text.match(/^BEGIN:VEVENT\r?$/gim)?.length !== events.length && text.trim()) incomplete();
  const replaced = new Map<string, Set<number>>();
  for (const event of events) {
    const id = event.source!.properties.find(p => p.name === "RECURRENCE-ID");
    if (!id) continue;
    const at = dateValue(id, zone);
    if (at === undefined) { incomplete(); continue; }
    if (!replaced.has(event.uid)) replaced.set(event.uid, new Set());
    replaced.get(event.uid)!.add(at);
  }
  for (const event of events) {
    if (event.status === "CANCELLED") continue;
    const [from, to] = event.allDay ? days : timed;
    const unknownZone = !event.allDay && event.source!.properties.some(p =>
      /^(?:DTSTART|DTEND)$/.test(p.name) && !p.value.endsWith("Z") && p.params.TZID && !knownZone(p.params.TZID));
    for (const interval of occurrences(event, from, to, zone, spend, incomplete)) {
      if (event.recurrenceId === undefined && replaced.get(event.uid)?.has(interval.start)) continue;
      yield { event, unknownZone, ...interval };
    }
  }
}
