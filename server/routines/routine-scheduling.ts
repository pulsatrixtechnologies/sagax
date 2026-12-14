import type { RoutineRun } from "./routine-run-types.ts";
import { MAX_DATE_MS } from "./routine-loaders.ts";
import { normalizeCronSchedule, nextCronRuns, type RoutineCronSchedule } from "../../shared/routine-schedule.ts";
import { applyTiming, cappedWindow, hasTimingInput, isFlexibleSchedule, type RoutineWindowTiming } from "../../shared/routine-timing.ts";
import { cleanGithubEventSchedule, type RoutineGithubEventSchedule } from "../../shared/routine-github.ts";
import { cleanProductEventSchedule, type RoutineProductEventSchedule } from "../../shared/routine-product-event.ts";
import { isTriggerSchedule } from "../../shared/routines.ts";
import type { LimitResetSchedule, LimitResetScheduleInput } from "../../shared/limit-reset.ts";
import { zonedParts, zonedTimeToUtc } from "../../shared/zoned-time.ts";
import type { RoutineFailureFacts } from "./routine-recovery.ts";

export interface RoutineIntervalWindow {
  start: string;
  end: string;
}

export interface RoutineIntervalSchedule {
  type: "interval";
  everyMinutes: number;
  anchorAt: number;
  /** Local weekdays (`0` is Sunday). Missing means every day. */
  weekdays?: number[];
  /** Local, same-day wall-clock window. Missing means all day. */
  window?: RoutineIntervalWindow;
  /** Inclusive epoch-millisecond cutoff. Missing means the series never ends. */
  endsAt?: number;
}

/** Input-only nullable restrictions let current clients deliberately clear a
 * restriction while an omitted field remains distinguishable for legacy
 * clients that know only the interval cadence and anchor. */
export type RoutineIntervalScheduleInput = Omit<RoutineIntervalSchedule, "weekdays" | "window" | "endsAt"> & {
  weekdays?: number[] | null;
  window?: RoutineIntervalWindow | null;
  endsAt?: number | null;
} & RoutineWindowTiming;

export type RoutineSchedule =
  | { type: "once"; at: number }
  | ({ type: "daily"; time: string; weekdays: number[] } & RoutineWindowTiming)
  | (RoutineCronSchedule & RoutineWindowTiming)
  | (RoutineIntervalSchedule & RoutineWindowTiming)
  /** Runs when an engine's usage limit resets (shared/limit-reset.ts). */
  | LimitResetSchedule
  | { type: "webhook" }
  | { type: "event"; source: "email" }
  | RoutineGithubEventSchedule
  | RoutineProductEventSchedule;

export type RoutineScheduleInput =
  | Exclude<RoutineSchedule, RoutineIntervalSchedule | LimitResetSchedule>
  | LimitResetScheduleInput
  | RoutineIntervalScheduleInput;

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const LOCAL_DAY_MS = 24 * 60 * 60_000;
const INTERVAL_RESTRICTION_SEARCH_MS = 9 * LOCAL_DAY_MS;
const CLOCK_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function cleanDays(days: unknown): number[] {
  if (!Array.isArray(days)) return ALL_DAYS;
  const out = [...new Set(days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  return out.length ? out : ALL_DAYS;
}

function cleanIntervalWeekdays(value: unknown): number[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > ALL_DAYS.length) {
    throw new Error("Choose at least one valid interval day");
  }
  if (value.some((day) => typeof day !== "number" || !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new Error("Interval days must be whole numbers from 0 to 6");
  }
  if (new Set(value).size !== value.length) throw new Error("Choose each interval day only once");
  const weekdays = [...value].sort((a, b) => a - b);
  return weekdays.length === ALL_DAYS.length ? undefined : weekdays;
}

function clockMinutes(value: string): number | null {
  const match = CLOCK_TIME.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function cleanIntervalWindow(value: unknown, everyMinutes: number): RoutineIntervalWindow | undefined {
  if (value == null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Choose a valid interval time window");
  }
  const candidate = value as Partial<RoutineIntervalWindow>;
  const start = typeof candidate.start === "string" ? candidate.start : "";
  const end = typeof candidate.end === "string" ? candidate.end : "";
  const startMinutes = clockMinutes(start);
  const endMinutes = clockMinutes(end);
  if (startMinutes == null || endMinutes == null) {
    throw new Error("Interval window times must use HH:MM");
  }
  if (startMinutes >= endMinutes) {
    throw new Error("Interval window must start before it ends on the same day");
  }
  if (endMinutes - startMinutes < everyMinutes) {
    throw new Error("Interval window must be at least as long as the interval");
  }
  return { start, end };
}

function cleanIntervalEndsAt(value: unknown, anchorAt: number): number | undefined {
  if (value == null) return undefined;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < anchorAt ||
    value > MAX_DATE_MS
  ) {
    throw new Error("Choose a valid interval end time after its start");
  }
  return value;
}

export class RoutineScheduleError extends Error {
  readonly status = 400;
}

function parseSchedule(schedule: RoutineScheduleInput, after: number): RoutineSchedule {
  if (schedule?.type === "cron") {
    const base = normalizeCronSchedule({ type: "cron", expression: schedule.expression, timeZone: schedule.timeZone, endDate: schedule.endDate }, after);
    return applyTiming(base, schedule);
  }
  if (schedule?.type === "webhook" || schedule?.type === "event") {
    if (hasTimingInput(schedule)) throw new Error("A trigger routine has no clock");
    if (schedule.type === "webhook") return { type: "webhook" };
    if (schedule.source === "github") return cleanGithubEventSchedule(schedule);
    if (schedule.source === "perspicax") return cleanProductEventSchedule(schedule);
    if (schedule.source !== "email") throw new Error("Choose a supported schedule");
    return { type: "event", source: "email" };
  }
  if (schedule?.type === "once") {
    if (hasTimingInput(schedule)) throw new Error("A one-time routine starts at its chosen time");
    const at = Number(schedule.at);
    if (!Number.isFinite(at) || Math.abs(at) > MAX_DATE_MS) throw new Error("Choose a valid date and time");
    return { type: "once", at };
  }
  if (schedule?.type === "daily") {
    const time = String(schedule.time ?? "");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Time must use HH:MM");
    const base = { type: "daily" as const, time, weekdays: cleanDays(schedule.weekdays) };
    return applyTiming(base, schedule);
  }
  if (schedule?.type === "interval") {
    const { everyMinutes, anchorAt } = schedule;
    if (typeof everyMinutes !== "number" || !Number.isInteger(everyMinutes) || everyMinutes < 5 || everyMinutes > 1_440) {
      throw new Error("Interval must be a whole number from 5 to 1440 minutes");
    }
    if (
      typeof anchorAt !== "number" ||
      !Number.isSafeInteger(anchorAt) ||
      anchorAt < 0 ||
      anchorAt > MAX_DATE_MS
    ) {
      throw new Error("Choose a valid interval start time");
    }
    const weekdays = cleanIntervalWeekdays(schedule.weekdays);
    const window = cleanIntervalWindow(schedule.window, everyMinutes);
    const endsAt = cleanIntervalEndsAt(schedule.endsAt, anchorAt);
    return applyTiming({
      type: "interval",
      everyMinutes,
      anchorAt,
      ...(weekdays ? { weekdays } : {}),
      ...(window ? { window } : {}),
      ...(endsAt === undefined ? {} : { endsAt }),
    }, schedule);
  }
  if (schedule?.type === "limit_reset") {
    if (hasTimingInput(schedule)) throw new Error("A limit-reset routine has no fixed clock");
    const engine = typeof schedule.engine === "string" ? schedule.engine.trim() : "";
    if (!engine || engine.length > 128) throw new Error("Choose an engine whose limit this waits for");
    const repeat = schedule.repeat === "every_reset" ? "every_reset" as const : "once" as const;
    const at = schedule.at === null || schedule.at === undefined ? null
      : (typeof schedule.at === "number" && Number.isFinite(schedule.at) ? schedule.at : null);
    return { type: "limit_reset", engine, repeat, at };
  }
  throw new Error("Choose a supported schedule");
}

export function cleanSchedule(schedule: RoutineScheduleInput, after: number): RoutineSchedule {
  try { return parseSchedule(schedule, after); }
  catch (error) { throw new RoutineScheduleError((error as Error).message); }
}

export function loadSchedule(value: unknown, after: number): RoutineSchedule | null {
  try {
    return cleanSchedule(value as RoutineScheduleInput, after);
  } catch {
    return null;
  }
}

/** Whether an interval only runs on some weekdays, in a window or until an end. */
export function intervalHasRestrictions(
  schedule: Pick<RoutineIntervalSchedule, "weekdays" | "window" | "endsAt">,
): boolean {
  return schedule.weekdays !== undefined || schedule.window !== undefined || schedule.endsAt !== undefined;
}

// The zone routines read wall clocks in.
// Daily times, interval windows and weekdays are wall-clock rules. They are
// read in the zone the person chose (server/bots/bot-settings.ts) when there is
// one, else in the host's, as they always were. Cron schedules carry their
// own zone and never use this.
let routineZoneResolver: () => string | undefined = () => undefined;
/** Set by the server: the configured zone, or undefined for the host's. */
export function setRoutineTimeZone(resolver: () => string | undefined): void {
  routineZoneResolver = resolver;
}
const HOST_ZONE = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
/** The zone to read a schedule in, or undefined for the host's own clock. */
export function scheduleZone(zone: string | undefined): string | undefined {
  const chosen = zone ?? routineZoneResolver();
  if (!chosen || chosen === HOST_ZONE()) return undefined;
  try { new Intl.DateTimeFormat("en-US", { timeZone: chosen }).format(0); }
  catch { return undefined; }
  return chosen;
}
function wallClock(at: number, zone: string | undefined): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  if (zone) return zonedParts(at, zone);
  const date = new Date(at);
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), weekday: date.getDay() };
}

export function intervalAllowsOccurrence(schedule: RoutineIntervalSchedule, at: number, zone?: string): boolean {
  if (schedule.endsAt !== undefined && at > schedule.endsAt) return false;
  const clock = wallClock(at, scheduleZone(zone));
  if (schedule.weekdays && !schedule.weekdays.includes(clock.weekday)) return false;
  if (schedule.window) {
    const minute = clock.hour * 60 + clock.minute;
    const start = clockMinutes(schedule.window.start)!;
    const end = clockMinutes(schedule.window.end)!;
    if (minute < start || minute >= end) return false;
  }
  return true;
}

export function isSameLocalDay(left: number, right: number, zone?: string): boolean {
  const resolved = scheduleZone(zone);
  const a = wallClock(left, resolved);
  const b = wallClock(right, resolved);
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

function nextAlignedInterval(schedule: RoutineIntervalSchedule, after: number): number | null {
  if (schedule.anchorAt > after) return schedule.anchorAt;
  const intervalMs = schedule.everyMinutes * 60_000;
  const intervalsElapsed = Math.floor((after - schedule.anchorAt) / intervalMs);
  const candidate = schedule.anchorAt + (intervalsElapsed + 1) * intervalMs;
  return Number.isSafeInteger(candidate) && candidate <= MAX_DATE_MS ? candidate : null;
}

/** Next occurrence strictly after `after`: cron uses its saved zone; daily
 * times, windows and weekdays use `zone`, else the configured routine zone
 * (setRoutineTimeZone), else the host's. */
export function nextOccurrence(schedule: RoutineSchedule, after: number, zone?: string): number | null {
  if (isTriggerSchedule(schedule)) return null;
  if (schedule.type === "limit_reset") return schedule.at !== null && schedule.at > after ? schedule.at : null;
  if (schedule.type === "once") return schedule.at > after ? schedule.at : null;
  if (schedule.type === "cron") return nextCronRuns(schedule, after, 1)[0] ?? null;
  if (schedule.type === "interval") {
    const intervalMs = schedule.everyMinutes * 60_000;
    let candidate = nextAlignedInterval(schedule, after);
    if (!intervalHasRestrictions(schedule)) return candidate;
    const maxCandidates = Math.ceil(INTERVAL_RESTRICTION_SEARCH_MS / intervalMs) + 2;
    for (let checked = 0; candidate !== null && checked < maxCandidates; checked++) {
      if (schedule.endsAt !== undefined && candidate > schedule.endsAt) return null;
      if (intervalAllowsOccurrence(schedule, candidate, zone)) return candidate;
      const next = candidate + intervalMs;
      candidate = Number.isSafeInteger(next) && next <= MAX_DATE_MS ? next : null;
    }
    return null;
  }
  const [hour, minute] = schedule.time.split(":").map(Number);
  const weekdays = new Set(cleanDays(schedule.weekdays));
  const resolved = scheduleZone(zone);
  if (resolved) {
    const today = zonedParts(after, resolved);
    for (let offset = 0; offset <= 8; offset++) {
      const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
      const at = zonedTimeToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour!, minute!, resolved);
      if (at > after && weekdays.has(date.getUTCDay())) return at;
    }
    return null;
  }
  for (let offset = 0; offset <= 8; offset++) {
    const d = new Date(after);
    d.setDate(d.getDate() + offset);
    d.setHours(hour, minute, 0, 0);
    if (d.getTime() > after && weekdays.has(d.getDay())) return d.getTime();
  }
  return null;
}

/** Whether a recurring schedule has an occurrence on the local day of `at`.
 * A start-up run follows the schedule's days: a weekday cron or a daily
 * routine that skips Saturday does not run on a Saturday start. Schedules
 * with no day rule (plain intervals, triggers) always count. */
export function scheduleRunsOnDay(schedule: RoutineSchedule, at: number, zone?: string): boolean {
  if (schedule.type === "daily") return cleanDays(schedule.weekdays).includes(wallClock(at, scheduleZone(zone)).weekday);
  if (schedule.type === "interval") return !schedule.weekdays || schedule.weekdays.includes(wallClock(at, scheduleZone(zone)).weekday);
  if (schedule.type !== "cron") return true;
  // Cron reads its own saved zone, never the routine zone.
  const cronZone = schedule.timeZone && schedule.timeZone !== HOST_ZONE() ? schedule.timeZone : undefined;
  const clock = wallClock(at, cronZone);
  const dayStart = cronZone ? zonedTimeToUtc(clock.year, clock.month, clock.day, 0, 0, cronZone)
    : new Date(clock.year, clock.month - 1, clock.day).getTime();
  const nextDay = cronZone
    ? (() => { const d = new Date(Date.UTC(clock.year, clock.month - 1, clock.day + 1)); return zonedTimeToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 0, 0, cronZone); })()
    : new Date(clock.year, clock.month - 1, clock.day + 1).getTime();
  const first = nextOccurrence(schedule, dayStart - 1);
  return first !== null && first < nextDay;
}

/** Next scheduled occurrence and one interval of its schedule, for a run that schedule started.
 * None for any other trigger (manual, startup, webhook, proactive), and none for a one-time, trigger, or limit-reset routine. */
export function nextScheduledRun(run: Pick<RoutineRun, "routineId" | "triggerSource" | "manual">, routines: readonly { id: string; enabled: boolean; nextRunAt: number | null; schedule: RoutineSchedule }[]): RoutineFailureFacts["nextScheduled"] {
  if ((run.triggerSource ?? (run.manual ? "manual" : "schedule")) !== "schedule") return undefined;
  const routine = routines.find((candidate) => candidate.id === run.routineId);
  if (!routine?.enabled || routine.nextRunAt == null) return undefined;
  const { schedule, nextRunAt: at } = routine;
  const following = schedule.type === "cron" ? nextOccurrence(schedule, at) : null;
  const interval = schedule.type === "interval" ? schedule.everyMinutes * 60_000 : schedule.type === "daily" ? LOCAL_DAY_MS
    : following !== null ? following - at : null;
  return interval === null ? undefined : { at, interval };
}

/** #5127: the last instant a queued flexible run may still start. With the
 * nominal slot, that is the late edge. Without it (a run queued before the
 * slot was stored), the hashed start plus both sides, which is never earlier
 * than the late edge. */
export function flexibleDeadline(schedule: Parameters<typeof cappedWindow>[0], run: Pick<RoutineRun, "slotAt" | "scheduledFor">): number {
  const window = cappedWindow(schedule, run.slotAt ?? run.scheduledFor);
  if (run.slotAt != null) return run.slotAt + window.late * 60_000;
  return run.scheduledFor + (window.early + window.late) * 60_000;
}

export function latestIntervalOccurrence(
  schedule: RoutineIntervalSchedule,
  at: number,
  zone?: string,
): number | null {
  const intervalMs = schedule.everyMinutes * 60_000;
  const ceiling = Math.min(at, schedule.endsAt ?? at);
  if (schedule.anchorAt > ceiling) return null;
  let candidate = schedule.anchorAt + Math.floor((ceiling - schedule.anchorAt) / intervalMs) * intervalMs;
  if (!intervalHasRestrictions(schedule)) return candidate;
  const maxCandidates = Math.ceil(INTERVAL_RESTRICTION_SEARCH_MS / intervalMs) + 2;
  for (let checked = 0; checked < maxCandidates; checked++) {
    if (intervalAllowsOccurrence(schedule, candidate, zone)) return candidate;
    const previous = candidate - intervalMs;
    if (!Number.isSafeInteger(previous) || previous < schedule.anchorAt) return null;
    candidate = previous;
  }
  return null;
}

export function mergeScheduleUpdate(
  current: RoutineSchedule,
  incoming: RoutineScheduleInput,
): RoutineScheduleInput {
  if (current.type !== "interval" || incoming.type !== "interval") return keepTiming(current, incoming, incoming);
  const merged: RoutineIntervalScheduleInput = { ...incoming };
  if (!Object.hasOwn(incoming, "weekdays") && current.weekdays) {
    merged.weekdays = [...current.weekdays];
  }
  if (!Object.hasOwn(incoming, "window") && current.window) {
    merged.window = { ...current.window };
  }
  if (!Object.hasOwn(incoming, "endsAt") && current.endsAt !== undefined) {
    merged.endsAt = current.endsAt;
  }
  return keepTiming(current, incoming, merged);
}

/** A schedule edit keeps flexible timing unless the update names a timing of its own. */
function keepTiming(
  current: RoutineSchedule,
  incoming: RoutineScheduleInput,
  base: RoutineScheduleInput,
): RoutineScheduleInput {
  if (isTriggerSchedule(base) || isTriggerSchedule(incoming) || isTriggerSchedule(current)) return base;
  if (base.type === "once" || incoming.type === "once" || current.type === "once") return base;
  // Limit-reset has no flexible window; keep its derived `at` alone.
  if (base.type === "limit_reset" || incoming.type === "limit_reset" || current.type === "limit_reset") return base;
  if (Object.hasOwn(incoming, "timing") || !isFlexibleSchedule(current)) return base;
  const sentEarly = Object.hasOwn(incoming, "windowEarlyMinutes");
  const sentLate = Object.hasOwn(incoming, "windowLateMinutes");
  // Minutes without a timing choice update the stored flexible window.
  // An exact routine has already returned above, so the same input is rejected
  // later, as it is on create.
  if (sentEarly || sentLate) {
    return {
      ...base,
      timing: "flexible",
      windowEarlyMinutes: sentEarly ? incoming.windowEarlyMinutes : current.windowEarlyMinutes,
      windowLateMinutes: sentLate ? incoming.windowLateMinutes : current.windowLateMinutes,
    };
  }
  return {
    ...base,
    timing: "flexible",
    windowEarlyMinutes: current.windowEarlyMinutes,
    windowLateMinutes: current.windowLateMinutes,
  };
}
