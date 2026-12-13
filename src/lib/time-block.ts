// A block of time refuses an end that does not follow its start before the
// write. An equal end is refused here; the server still accepts one. Clock
// values are minute counts (at most a day). A date-time is an instant.
import { t } from "@/lib/i18n";
import { parseTimeOfDay } from "@/lib/time-of-day";

/** A clock time is minutes since midnight. A date-time is an epoch instant. */
type TimeUnit = "minutes" | "milliseconds";

interface Instant {
  at: number;
  unit: TimeUnit;
}

/** The unit comes from the text (a clock or a date-time), never from how large the number is. */
function instantOf(value: unknown): Instant | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return undefined;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) {
    const parsed = Date.parse(text.length === 16 ? `${text}:00` : text);
    return Number.isNaN(parsed) ? undefined : { at: parsed, unit: "milliseconds" };
  }
  const clock = parseTimeOfDay(text);
  return typeof clock === "number" ? { at: clock, unit: "minutes" } : undefined;
}

function pairOf(start: unknown, end: unknown): { from: Instant; to: Instant } | undefined {
  const from = instantOf(start);
  const to = instantOf(end);
  if (!from || !to || from.unit !== to.unit) return undefined;
  return { from, to };
}

/** True when both sides parse in the same unit and the end is not after the start. */
export function endsBeforeStart(start: unknown, end: unknown): boolean {
  const pair = pairOf(start, end);
  if (!pair) return false;
  return pair.to.at <= pair.from.at;
}

/** Minutes between two instants of one unit. A millisecond span is divided; a clock span already is minutes. */
function minutesBetween(from: number, to: number, unit: TimeUnit): number | undefined {
  const delta = to - from;
  if (delta <= 0) return undefined;
  const minutes = unit === "milliseconds" ? Math.round(delta / 60_000) : delta;
  return minutes > 0 ? minutes : undefined;
}

/** The span in minutes, when the end follows the start. */
export function spanMinutes(start: unknown, end: unknown): number | undefined {
  const pair = pairOf(start, end);
  if (!pair) return undefined;
  return minutesBetween(pair.from.at, pair.to.at, pair.from.unit);
}

export function durationText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours <= 0) return t("recordWindow.schedule.durationMinutes", { count: minutes });
  if (rest === 0) return t("recordWindow.schedule.durationHours", { hours });
  return t("recordWindow.schedule.durationHoursMinutes", { hours, minutes: String(rest).padStart(2, "0") });
}

/** The form's verdict: an error that blocks the write, or the duration to show. */
export function scheduleOrderGuard(start: unknown, end: unknown): { error?: string; note?: string } | undefined {
  if (instantOf(start) === undefined || instantOf(end) === undefined) return undefined;
  if (endsBeforeStart(start, end)) return { error: t("recordWindow.schedule.endBeforeStart") };
  const span = spanMinutes(start, end);
  return span === undefined ? undefined : { note: durationText(span) };
}
