// A small iCalendar (RFC 5545) reader for the calendar poller
// (server/triggers/trigger-pollers.ts): the VEVENTs of a feed, and the start times
// of each one inside a window. Recurrence: DAILY, WEEKLY (BYDAY), MONTHLY
// (by month day) and YEARLY with INTERVAL, COUNT, UNTIL and EXDATE, plus
// overridden instances (RECURRENCE-ID). Time zones by IANA TZID, a few
// Windows names, else UTC. All-day events have no start time to warn about
// and are left out unless a schedule zone is supplied. Input is untrusted: sizes are capped, nothing is
// evaluated.

import { DAYS, RecurrenceBudget } from "./ics-recurrence.ts";

const MAX_EVENTS = 5_000;
const MAX_TEXT = 1_000;

const WINDOWS_ZONES: Record<string, string> = {
  "eastern standard time": "America/New_York",
  "central standard time": "America/Chicago",
  "mountain standard time": "America/Denver",
  "us mountain standard time": "America/Phoenix",
  "pacific standard time": "America/Los_Angeles",
  "atlantic standard time": "America/Halifax",
  "newfoundland standard time": "America/St_Johns",
  "alaskan standard time": "America/Anchorage",
  "hawaiian standard time": "Pacific/Honolulu",
  "gmt standard time": "Europe/London",
  "greenwich standard time": "Atlantic/Reykjavik",
  "w. europe standard time": "Europe/Berlin",
  "romance standard time": "Europe/Paris",
  "central europe standard time": "Europe/Budapest",
  "central european standard time": "Europe/Warsaw",
  "e. europe standard time": "Europe/Chisinau",
  "fle standard time": "Europe/Kiev",
  "tokyo standard time": "Asia/Tokyo",
  "china standard time": "Asia/Shanghai",
  "india standard time": "Asia/Kolkata",
  "aus eastern standard time": "Australia/Sydney",
  "utc": "UTC",
  "coordinated universal time": "UTC",
};

export interface IcsEvent {
  uid: string;
  summary: string;
  description?: string;
  location?: string;
  organizer?: string;
  url?: string;
  status?: string;
  /** UTC milliseconds; undefined for an all-day event. */
  start?: number;
  allDay: boolean;
  rrule?: string;
  /** Wall-clock parts and zone of DTSTART, to step recurrences in local time. */
  local?: { parts: WallClock; zone: string };
  exdates: number[];
  /** Set on an overridden instance: the original start it replaces. */
  recurrenceId?: number;
  /** Every property as written, when asked for (server/calendar/ics-invitations.ts). */
  source?: IcsSource;
}

export interface IcsSource {
  properties: Property[];
  /** Someone on the guest list could not be read. */
  incompleteRoster: boolean;
}

export interface WallClock { year: number; month: number; day: number; hour: number; minute: number; second: number }

export interface Property {
  name: string;
  params: Record<string, string>;
  value: string;
  /** A parameter has no value, or is written twice and only the last one is in `params`. */
  unclear?: true;
}

export function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function parseLine(line: string): Property | null {
  // NAME;PARAM=a;PARAM="b:c":value (a quoted param may hold : and ;)
  let index = 0;
  let inQuote = false;
  for (; index < line.length; index += 1) {
    const char = line[index];
    if (char === "\"") inQuote = !inQuote;
    else if (char === ":" && !inQuote) break;
  }
  if (index >= line.length) return null;
  const head = line.slice(0, index);
  const value = line.slice(index + 1);
  const parts = head.match(/(?:[^;"]|"[^"]*")+/g) ?? [];
  const name = (parts.shift() ?? "").toUpperCase();
  if (!name) return null;
  const params: Record<string, string> = {};
  let unclear = false;
  for (const part of parts) {
    const eq = part.indexOf("=");
    const key = part.slice(0, Math.max(eq, 0)).toUpperCase();
    if (!key || Object.hasOwn(params, key)) unclear = true;
    if (key) params[key] = part.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name, params, value, ...(unclear ? { unclear } : {}) };
}

export function unescapeText(value: string, limit = MAX_TEXT): string {
  return value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").slice(0, limit);
}

const knownZones = new Map<string, string | undefined>();

/** The zone a TZID names, or undefined when this server does not know it. */
export function knownZone(tzid: string): string | undefined {
  const clean = tzid.replace(/^\//, "").trim();
  const windows = clean.toLowerCase();
  if (Object.hasOwn(WINDOWS_ZONES, windows)) return WINDOWS_ZONES[windows];
  if (knownZones.has(clean)) return knownZones.get(clean);
  if (knownZones.size >= 256) knownZones.clear();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: clean });
    knownZones.set(clean, clean);
    return clean;
  } catch {
    // Calendar vendors prefix IANA names with a domain and a version.
    // Keep multi-part names intact, without accepting arbitrary city aliases.
    const suffix = clean.match(/\/(?:Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)\/[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)?$/)?.[0];
    const zone = suffix ? knownZone(suffix.slice(1)) : undefined;
    knownZones.set(clean, zone);
    return zone;
  }
}

/** The same, for display and triggers: a time in an unknown zone is read as UTC. */
export function zoneFor(tzid: string | undefined): string {
  return (tzid && knownZone(tzid)) || "UTC";
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function zoneOffset(utc: number, zone: string): number {
  if (zone === "UTC") return 0;
  let format = formatters.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", timeZoneName: "longOffset" });
    formatters.set(zone, format);
  }
  // Read the offset directly, including historical offsets with seconds.
  const match = /GMT(?:([+-])(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(format.format(utc));
  if (!match) throw new Error("Unknown time zone offset");
  if (!match[1]) return 0;
  const seconds = Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0);
  return seconds * (match[1] === "-" ? -1000 : 1000);
}

/** UTC milliseconds of a wall-clock time in a zone. */
export function wallToUtc(wall: WallClock, zone: string): number {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const first = guess - zoneOffset(guess, zone);
  const second = guess - zoneOffset(first, zone);
  return second;
}

export function parseWallTime(prop: Property) {
  const value = prop.value.trim();
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value);
  if (!match) return null;
  const wall: WallClock = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]), hour: Number(match[4] ?? 0), minute: Number(match[5] ?? 0), second: Number(match[6] ?? 0) };
  return { wall, allDay: match[4] === undefined || prop.params.VALUE === "DATE", zulu: !!match[7] };
}

export function parseDateValue(prop: Property, scheduleZone?: string): { utc?: number; wall?: WallClock; zone: string; allDay: boolean } | null {
  const parsed = parseWallTime(prop);
  if (!parsed) return null;
  const { wall, allDay, zulu } = parsed;
  if (allDay && !scheduleZone) return { wall, zone: "UTC", allDay };
  // A schedule reads a time in an unknown zone as its person's own, and says so (icloud-schedule.ts).
  const zone = zulu ? "UTC" : scheduleZone ? (prop.params.TZID && knownZone(prop.params.TZID)) || zoneFor(scheduleZone) : zoneFor(prop.params.TZID);
  return { utc: wallToUtc(wall, zone), wall, zone, allDay };
}

function organizerOf(prop: Property): string {
  const email = prop.value.replace(/^mailto:/i, "").trim();
  const name = prop.params.CN?.trim();
  return name && email ? `${name} <${email}>` : name || email;
}

export function parseIcs(text: string, withSource = false, scheduleZone?: string): IcsEvent[] {
  const events: IcsEvent[] = [];
  let current: Property[] | null = null;
  let depth = 0;
  let incompleteRoster = false;
  for (const line of unfold(text)) {
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VEVENT") { current = []; depth = 0; incompleteRoster = false; continue; }
    if (!current) continue;
    if (upper.startsWith("BEGIN:")) {
      // A person listed in a component of their own (RFC 9073) is not read.
      if (upper.trim() === "BEGIN:PARTICIPANT") incompleteRoster = true;
      depth += 1;
      continue;
    }
    if (upper.startsWith("END:") && depth > 0) { depth -= 1; continue; }
    if (upper === "END:VEVENT") {
      const event = buildEvent(current, scheduleZone);
      if (event) events.push(withSource ? { ...event, source: { properties: current, incompleteRoster } } : event);
      current = null;
      if (events.length >= MAX_EVENTS) break;
      continue;
    }
    if (depth > 0) continue; // VALARM and friends
    const prop = parseLine(line);
    // A malformed guest must not disappear from a seemingly internal roster.
    if (/^(ATTENDEE|ORGANIZER)\b/i.test(line) && prop?.name !== "ATTENDEE" && prop?.name !== "ORGANIZER") incompleteRoster = true;
    if (prop) current.push(prop);
  }
  return events;
}

function buildEvent(props: Property[], scheduleZone?: string): IcsEvent | null {
  const get = (name: string) => props.find((prop) => prop.name === name);
  const uid = get("UID")?.value.trim();
  // A cancelled exception can carry just the original start. Only schedule
  // reads use it as a tombstone. Invitation evidence still requires DTSTART.
  const cancelled = scheduleZone && get("STATUS")?.value.trim().toUpperCase() === "CANCELLED";
  const start = get("DTSTART") ?? (cancelled ? get("RECURRENCE-ID") : undefined);
  if (!uid || !start) return null;
  const parsed = parseDateValue(start, scheduleZone);
  if (!parsed) return null;
  const exdates: number[] = [];
  for (const prop of props.filter((entry) => entry.name === "EXDATE")) {
    let previous: string | undefined;
    let utc: number | undefined;
    for (const value of prop.value.split(",")) {
      if (value !== previous) utc = parseDateValue({ ...prop, value }, scheduleZone)?.utc;
      previous = value;
      if (utc !== undefined) exdates.push(utc);
    }
  }
  const recurrence = get("RECURRENCE-ID");
  const recurrenceId = recurrence ? parseDateValue(recurrence, scheduleZone)?.utc : undefined;
  const organizer = get("ORGANIZER");
  return {
    uid: uid.slice(0, 500),
    summary: unescapeText(get("SUMMARY")?.value ?? "").slice(0, 300),
    ...(get("DESCRIPTION") ? { description: unescapeText(get("DESCRIPTION")!.value) } : {}),
    ...(get("LOCATION") ? { location: unescapeText(get("LOCATION")!.value).slice(0, 300) } : {}),
    ...(organizer ? { organizer: organizerOf(organizer).slice(0, 300) } : {}),
    ...(get("URL") ? { url: get("URL")!.value.trim().slice(0, 1_000) } : {}),
    ...(get("STATUS") ? { status: get("STATUS")!.value.trim().toUpperCase() } : {}),
    ...(parsed.utc !== undefined ? { start: parsed.utc } : {}),
    allDay: parsed.allDay,
    ...(get("RRULE") ? { rrule: get("RRULE")!.value.trim() } : {}),
    ...(parsed.wall && parsed.utc !== undefined ? { local: { parts: parsed.wall, zone: parsed.zone } } : {}),
    exdates,
    ...(recurrenceId !== undefined ? { recurrenceId } : {}),
  };
}

function addDays(wall: WallClock, days: number): WallClock {
  const date = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + days));
  return { ...wall, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function weekday(wall: WallClock): number {
  return new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

// Month ends and leap days can skip periods. The Gregorian pattern repeats
// every 400 years, even when the interval skips months.
function countMonths(base: WallClock, stride: number, periods: number): number {
  if (base.day <= 28) return periods;
  let total = 0;
  for (let i = 0; i < Math.min(periods, 4800); i++) {
    const months = base.month - 1 + i * stride;
    if (base.day <= daysInMonth(base.year + Math.floor(months / 12), months % 12 + 1)) {
      total += 1 + Math.floor((periods - i - 1) / 4800);
    }
  }
  return total;
}

/** Start times (UTC ms) of a master event's instances in [from, to]. */
function expand(event: IcsEvent, from: number, to: number, budget: RecurrenceBudget): number[] | undefined {
  if (event.start === undefined || !event.local) return [];
  if (!event.rrule) return event.start >= from && event.start <= to ? [event.start] : [];
  // Reminders accept partial rules. Only invitation evidence requires a strict parse.
  if (event.rrule.length > 16_384) return;
  const rule = new Map<string, string>();
  for (const part of event.rrule.toUpperCase().split(";")) {
    const [key, value] = part.split("=");
    if (key && value) rule.set(key, value);
  }
  const spend = budget.forEvent();
  const freq = rule.get("FREQ");
  const interval = Math.max(1, Math.min(1_000, Number(rule.get("INTERVAL")) || 1));
  const count = rule.get("COUNT") ? Math.max(1, Number(rule.get("COUNT")) || 1) : Infinity;
  const until = rule.get("UNTIL") ? parseDateValue({ name: "UNTIL", params: {}, value: rule.get("UNTIL")! }) : null;
  const untilMs = until ? until.utc ?? Date.UTC(until.wall!.year, until.wall!.month - 1, until.wall!.day, 23, 59, 59) : Infinity;
  const zone = event.local.zone;
  const base = event.local.parts;
  const firstDay = weekday(base);
  const byDay = (rule.get("BYDAY") ?? "").split(",")
    .map((day) => DAYS.indexOf(day.replace(/^[+-]?\d+/, ""))).filter((day) => day >= 0);
  const days = byDay.length ? [...new Set(byDay)].sort((a, b) => a - b) : [firstDay];
  const out: number[] = [];
  // Leave a full period for the partial first week and time zone transitions.
  // COUNT includes skipped occurrences, even those suppressed by EXDATE.
  let initial = 0;
  let produced = 0;
  if ((freq === "DAILY" || freq === "WEEKLY") && Number.isInteger(interval)) {
    const period = interval * (freq === "WEEKLY" ? 7 : 1) * 86_400_000;
    initial = Math.max(0, Math.floor((from - event.start) / period) - 1);
    if (initial && rule.has("COUNT")) {
      produced = freq === "DAILY" ? initial : initial * days.length - days.filter((day) => day < firstDay).length;
      if (produced >= count) return [];
    }
  }
  if ((freq === "MONTHLY" || freq === "YEARLY") && Number.isInteger(interval)) {
    const window = new Date(from);
    const months = (window.getUTCFullYear() - base.year) * 12 + window.getUTCMonth() + 1 - base.month;
    const stride = interval * (freq === "YEARLY" ? 12 : 1);
    initial = Math.max(0, Math.floor(months / stride) - 1);
    if (initial && rule.has("COUNT")) {
      produced = countMonths(base, stride, initial);
      if (produced >= count) return [];
    }
  }
  const exdates = new Set(event.exdates);
  const emit = (wall: WallClock): boolean => {
    const utc = wallToUtc(wall, zone);
    if (utc < event.start!) return true;
    if (utc > untilMs || produced >= count || utc > to) return false;
    produced += 1;
    if (utc >= from && !exdates.has(utc)) out.push(utc);
    return produced < count && utc < to && utc < untilMs;
  };
  for (let step = initial; ; step += 1) {
    if (freq !== "WEEKLY" && !spend()) return;
    if (freq === "DAILY") {
      if (!emit(addDays(base, step * interval))) break;
    } else if (freq === "WEEKLY") {
      const weekStart = addDays(base, step * 7 * interval - firstDay);
      let going = true;
      for (const day of days) {
        if (!spend()) return;
        if (!emit(addDays(weekStart, day))) { going = false; break; }
      }
      if (!going) break;
    } else if (freq === "MONTHLY") {
      const months = base.month - 1 + step * interval;
      const year = base.year + Math.floor(months / 12);
      const month = (months % 12) + 1;
      if (base.day > daysInMonth(year, month)) continue;
      if (!emit({ ...base, year, month })) break;
    } else if (freq === "YEARLY") {
      const year = base.year + step * interval;
      if (base.day > daysInMonth(year, base.month)) continue;
      if (!emit({ ...base, year })) break;
    } else {
      // Unsupported frequency: the first instance only.
      if (event.start >= from && event.start <= to) out.push(event.start);
      break;
    }
  }
  return out;
}

export interface IcsInstance {
  event: IcsEvent;
  start: number;
}

/** Every timed, non-cancelled instance starting in [from, to]. */
export function instancesBetween(events: IcsEvent[], from: number, to: number): IcsInstance[] {
  const budget = new RecurrenceBudget();
  let skipped = 0;
  const overrides = new Map<string, Set<number>>();
  for (const event of events) {
    if (event.recurrenceId === undefined) continue;
    if (!overrides.has(event.uid)) overrides.set(event.uid, new Set());
    overrides.get(event.uid)!.add(event.recurrenceId);
  }
  const out: IcsInstance[] = [];
  for (const event of events) {
    if (event.start === undefined || event.status === "CANCELLED") continue;
    if (event.recurrenceId !== undefined) {
      if (event.start !== undefined && event.start >= from && event.start <= to) out.push({ event, start: event.start });
      continue;
    }
    const replaced = overrides.get(event.uid);
    const starts = expand(event, from, to, budget);
    if (!starts) { skipped += 1; continue; }
    for (const start of starts) {
      if (!replaced?.has(start)) out.push({ event, start });
    }
  }
  if (skipped) console.warn("[calendar] Skipped recurring events outside supported limits:", skipped);
  return out.sort((a, b) => a.start - b.start);
}
