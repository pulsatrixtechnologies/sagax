// Who a calendar proves was invited to a meeting (server/meetings/meeting-invitation.ts).
// The calendar poller reads an iCalendar text as well as it can (ics.ts), which
// suits a reminder. Here an event decides whether an outside guest may have
// spoken, so whatever cannot be read with certainty answers "unknown" for the
// time it may cover, and a text read in part is refused whole.

import { DAYS, RecurrenceBudget, recurrenceRule } from "./ics-recurrence.ts";
import { knownZone, parseDateValue, parseIcs, unescapeText, unfold, wallToUtc, type IcsEvent, type Property, type WallClock } from "./ics.ts";

/** Whether an event is for the meeting looked for, for another one, for none, or cannot be told. */
export type LinkMatch = "same" | "other" | "none" | "unknown";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A counted series is stepped from its first day; past this many days it is not counted. */
const MAX_COUNTED_DAYS = 4_000;
const ONCE = ["UID", "DTSTART", "DTEND", "DURATION", "RRULE", "RECURRENCE-ID", "STATUS"];

/** Every component is closed, all inside a calendar that announces events. */
function isComplete(text: string, events: number): boolean {
  const open: string[] = [];
  let seen = 0;
  for (const raw of unfold(text.replace(/^\uFEFF/, ""))) {
    const line = raw.trim().toUpperCase();
    if (!line) continue;
    if (line.startsWith("BEGIN:")) {
      if ((open.length === 0) !== (line === "BEGIN:VCALENDAR")) return false;
      if (line === "BEGIN:VEVENT") seen += 1;
      open.push(line.slice(6));
    } else if (line.startsWith("END:")) {
      if (open.pop() !== line.slice(4)) return false;
    } else if (!open.length) return false;
    // A cancellation or an answer (METHOD:CANCEL, REPLY) invites nobody.
    else if (open.length === 1 && /^METHOD\b/.test(line) && !/:(PUBLISH|REQUEST)$/.test(line)) return false;
  }
  return !open.length && seen === events;
}

/** A date and time this server places without a guess. */
function isSure(prop: Property): boolean {
  const date = parseDateValue(prop);
  if (!date?.wall || date.allDay || prop.unclear) return false;
  if (!prop.value.trim().endsWith("Z")) {
    const zone = prop.params.TZID && knownZone(prop.params.TZID);
    // Intl also accepts abbreviations whose local meaning can differ.
    if (!zone || (/^[a-z]{2,5}$/i.test(zone) && !/^(UTC|GMT)$/i.test(zone))) return false;
  }
  const { year, month, day, hour, minute, second } = date.wall;
  const written = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return written.getUTCDate() === day && written.getUTCHours() === hour && written.getUTCMinutes() === minute;
}

function durationMs(value: string): number {
  const match = /^\+?P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)$/i.exec(value.trim());
  if (!match || /[PT]$/i.test(value.trim())) return NaN;
  const [weeks, days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  return (((weeks! * 7 + days!) * 24 + hours!) * 60 + minutes!) * 60_000 + seconds! * 1000;
}

const wallMs = (wall: WallClock) => Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);

type DayRule = (day: number) => boolean;

/** Which days a rule falls on, by day number since 1970, or undefined for a rule this reader does not cover. */
function dayRule(rule: ReadonlyMap<string, string>, first: number): DayRule | undefined {
  const parts = (day: number) => {
    const date = new Date(day * DAY);
    const year = date.getUTCFullYear(), month = date.getUTCMonth(), dayOfMonth = date.getUTCDate();
    return { year, month, dayOfMonth, weekday: date.getUTCDay(), length: new Date(Date.UTC(year, month + 1, 0)).getUTCDate() };
  };
  const numbers = (key: string, max: number): number[] | undefined => {
    const list = rule.get(key)?.split(",").map((one) => /^[+-]?\d{1,3}$/.test(one) ? Number(one) : NaN) ?? [];
    return list.every((one) => one && Math.abs(one) <= max) ? list : undefined;
  };
  const freq = rule.get("FREQ");
  const interval = rule.get("INTERVAL") ?? "1";
  const weekStart = DAYS.indexOf(rule.get("WKST") ?? "MO");
  const months = numbers("BYMONTH", 12), monthDays = numbers("BYMONTHDAY", 31), positions = numbers("BYSETPOS", 31);
  const weekdays = (rule.get("BYDAY")?.split(",") ?? []).map((one) => /^([+-]?[1-5])?(SU|MO|TU|WE|TH|FR|SA)$/.exec(one));
  if (!/^[1-9]\d{0,3}$/.test(interval) || weekStart < 0 || !months || !monthDays || !positions
    || months.some((month) => month < 0) || weekdays.includes(null)) return;
  if (Array.from(rule.keys()).some((key) => !["FREQ", "INTERVAL", "COUNT", "UNTIL", "WKST", "BYMONTH", "BYMONTHDAY", "BYSETPOS", "BYDAY"].includes(key))) return;
  const ordinals = weekdays.some((one) => one![1]);
  if (ordinals && freq !== "MONTHLY" && !(freq === "YEARLY" && months.length)) return;
  if (positions.length && (freq !== "MONTHLY" || !weekdays.length)) return;
  if (freq === "WEEKLY" && monthDays.length) return;

  const step = Number(interval);
  const from = parts(first);
  const weekOf = (day: number) => Math.floor((day - ((parts(day).weekday - weekStart + 7) % 7)) / 7);
  const onDay: DayRule = (day) => {
    const { month, dayOfMonth, weekday, length } = parts(day);
    if (months.length && !months.includes(month + 1)) return false;
    if (monthDays.length && !monthDays.includes(dayOfMonth) && !monthDays.includes(dayOfMonth - length - 1)) return false;
    return !weekdays.length || weekdays.some((one) => {
      const nth = Number(one![1] ?? 0);
      return DAYS[weekday] === one![2] && (!nth || nth === Math.ceil(dayOfMonth / 7) || nth === -Math.ceil((length - dayOfMonth + 1) / 7));
    });
  };
  const chosen = weekdays.length > 0 || monthDays.length > 0;
  if (freq === "DAILY") return (day) => (day - first) % step === 0 && onDay(day);
  if (freq === "WEEKLY") return (day) => (weekOf(day) - weekOf(first)) % step === 0 && onDay(day) && (chosen || parts(day).weekday === from.weekday);
  let monthStart: number | undefined;
  let all: number[] = [];
  if (freq === "MONTHLY") return (day) => {
    const { year, month, dayOfMonth, length } = parts(day);
    if (((year - from.year) * 12 + month - from.month) % step !== 0 || !onDay(day) || (!chosen && dayOfMonth !== from.dayOfMonth)) return false;
    if (!positions.length) return true;
    const start = day - dayOfMonth + 1;
    if (monthStart !== start) {
      monthStart = start;
      all = Array.from({ length }, (_, index) => start + index).filter(onDay);
    }
    return positions.includes(all.indexOf(day) + 1) || positions.includes(all.indexOf(day) - all.length);
  };
  // Weekdays or days of the month with no month cover the whole year.
  if (freq === "YEARLY" && (!chosen || months.length)) return (day) => {
    const { year, month, dayOfMonth } = parts(day);
    return (year - from.year) % step === 0 && onDay(day) && (chosen || dayOfMonth === from.dayOfMonth) && (months.length > 0 || month === from.month);
  };
}

interface Timing {
  /** Starts near the session, UTC milliseconds. */
  starts: number[];
  duration: number;
}

/** When an event falls near [from, to], or undefined when it may fall there and nothing tells. */
function timing(event: IcsEvent, from: number, to: number, budget: RecurrenceBudget): Timing | undefined {
  const { properties } = event.source!;
  const values = (name: string) => properties.filter((prop) => prop.name === name);
  const start = parseDateValue(values("DTSTART")[0]!)!;
  const begins = event.start ?? wallMs(start.wall!);
  const end = values("DTEND")[0], length = values("DURATION")[0];
  const endsAt = end && parseDateValue(end);
  const duration = end && length ? NaN
    : end ? (endsAt?.utc ?? (endsAt?.wall ? wallMs(endsAt.wall) : NaN)) - begins
      : length ? durationMs(length.value) : event.allDay ? DAY : 0;
  // Whatever else is unclear, nothing happens before the first start, except an added date.
  if (!values("RDATE").length && begins > to) return { starts: [], duration: 0 };
  if (values("RDATE").length || values("EXRULE").length || !(duration >= 0 && duration <= 366 * DAY)) return;
  if (!values("RRULE").length) return { starts: [begins], duration };

  const rule = recurrenceRule(event.rrule ?? "");
  if (!rule) return;
  const spend = budget.forEvent();
  const count = rule.get("COUNT"), untilText = rule.get("UNTIL");
  let until = Infinity;
  if (untilText) {
    const last = parseDateValue({ name: "UNTIL", params: {}, value: untilText });
    if (!last?.wall) return;
    // An end that names no time zone may be read a day later.
    until = untilText.endsWith("Z") ? last.utc! : wallMs(last.wall) + 2 * DAY;
    if (until + duration < from) return { starts: [], duration };
    if (!untilText.endsWith("Z") && to > wallMs(last.wall) - 2 * DAY) return;
  }
  const first = Math.floor(Date.UTC(start.wall!.year, start.wall!.month - 1, start.wall!.day) / DAY);
  const on = dayRule(rule, first);
  // A first start outside its own rule is undefined (RFC 5545, 3.8.5.3).
  if (!on?.(first) || (count && (untilText || !/^[1-9]\d{0,5}$/.test(count)))) return;
  const lastDay = Math.floor(to / DAY) + 1;
  const near = Math.max(first, Math.floor((from - duration) / DAY) - 1);
  if (count && lastDay - first > MAX_COUNTED_DAYS) return;
  const starts: number[] = [];
  let left = count ? Number(count) : Infinity;
  for (let day = count ? first : near; day <= lastDay && left > 0; day += 1) {
    if (!spend()) return;
    if (!on(day)) continue;
    left -= 1;
    if (day < near) continue;
    const date = new Date(day * DAY);
    const at = wallToUtc({ ...start.wall!, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }, start.zone);
    if (at <= until) starts.push(at);
  }
  return { starts, duration };
}

/** A start in the night the clocks change may be an hour away from where it is read. */
function nearClockChange(event: IcsEvent, start: number): boolean {
  const { parts, zone } = event.local!;
  if (parts.hour >= 4) return false;
  const date = new Date(start);
  const wall = (days: number) => wallToUtc({ ...parts, hour: 12, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() + days }, zone);
  return wall(2) - wall(-2) !== 4 * DAY;
}

/** The addresses an event names, or undefined when someone on it may be missing. */
function rosterOf({ source }: IcsEvent): string[] | undefined {
  const { properties, incompleteRoster } = source!;
  const people = properties.filter(({ name }) => name === "ORGANIZER" || name === "ATTENDEE");
  if (incompleteRoster || !people.some(({ name }) => name === "ORGANIZER") || !people.some(({ name }) => name === "ATTENDEE")) return;
  if (people.some(({ params, unclear }) => unclear || !/^0+$/.test(params["X-NUM-GUESTS"] ?? "0"))) return;
  return people.flatMap(({ value, params }) => [
    /^mailto:/i.test(value) ? value.slice(7).trim() : "",
    // Who sent it, who comes instead, the list it went to, the address behind the entry.
    ...["SENT-BY", "DELEGATED-TO", "DELEGATED-FROM", "MEMBER", "EMAIL"].flatMap((name) =>
      params[name]?.split(",").map((one) => one.replace(/"/g, "").trim().replace(/^mailto:/i, "")) ?? []),
  ]);
}

/** Every text and address of an event but its people. */
const textsOf = ({ source }: IcsEvent) => source!.properties
  .filter(({ name }) => name !== "ATTENDEE" && name !== "ORGANIZER")
  .flatMap(({ value, params }) => [unescapeText(value, value.length), ...Object.values(params)]);

/** The invitations to a meeting that overlap a session: the addresses each one
 * names, or undefined for one that may be and cannot be read. Throws on a text
 * read in part. */
export function icsInvitations(
  text: string,
  { startedAt, endedAt }: { startedAt: number; endedAt: number },
  linkIn: (fields: string[]) => LinkMatch,
): (string[] | undefined)[] {
  const budget = new RecurrenceBudget();
  const events = parseIcs(text, true);
  if (!isComplete(text, events.length)) throw new Error("Incomplete calendar");
  const series = new Map<string, { event: IcsEvent; link: LinkMatch }[]>();
  for (const event of events) {
    const one = { event, link: linkIn(textsOf(event)) };
    const others = series.get(event.uid);
    if (others) others.push(one); else series.set(event.uid, [one]);
  }
  const found: (string[] | undefined)[] = [];
  for (const group of series.values()) {
    if (!group.some(({ link }) => link === "same" || link === "unknown")) continue;
    const properties = group.flatMap(({ event }) => event.source!.properties);
    // Changed from one date on: the rest of the series cannot be placed.
    const moved = properties.some(({ name, params }) => name === "RECURRENCE-ID" && "RANGE" in params);
    const twice = group.some(({ event }) => ONCE.some((name) => event.source!.properties.filter((prop) => prop.name === name).length > 1));
    if (moved || twice) { found.push(undefined); continue; }
    const dates = properties.filter(({ name }) => ["DTSTART", "DTEND", "EXDATE", "RECURRENCE-ID"].includes(name))
      .flatMap((prop) => prop.value.split(",").map((value) => ({ ...prop, value })));
    const sure = dates.every(isSure);
    // Read in the wrong zone, a time is less than a day away.
    const slack = sure ? 0 : DAY;
    const from = startedAt - slack, to = endedAt + slack;
    const replaced = new Set(group.map(({ event }) => event.recurrenceId));
    for (const { event, link } of group) {
      if (event.status === "CANCELLED") continue;
      const when = timing(event, from, to, budget);
      if (!when) { found.push(undefined); continue; }
      const excluded = new Set(event.exdates);
      for (const start of when.starts) {
        if (sure && event.recurrenceId === undefined && (replaced.has(start) || excluded.has(start))) continue;
        const clear = sure && !nearClockChange(event, start);
        const margin = clear || slack ? 0 : HOUR;
        if (start - margin > to || (start + when.duration + margin <= from && start < from)) continue;
        // A date that kept no link of its series may still be held on it.
        if (link === "same" && clear) found.push(rosterOf(event));
        else if (link !== "other") found.push(undefined);
      }
    }
  }
  return found;
}
