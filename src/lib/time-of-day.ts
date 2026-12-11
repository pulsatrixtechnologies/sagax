// A time of day typed the way a person writes one ("930", "9 h 30", "21.30",
// "9h37", "midi", "9pm"). The stored value is "HH:mm". What is shown follows
// the app language, never the operating system's clock format. The typed
// field and the select-only widget picker share this module: the clock
// helpers, the stepped list, the label, and where the list opens.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { activeLocale, documentLanguage } from "@/lib/i18n";

const DAY = 24 * 60;
const NBSP = "\u00a0";

/** Minutes from midnight, null when the text is empty, undefined when it is not a time. */
export function parseTimeOfDay(raw: string): number | null | undefined {
  let text = raw.trim().toLowerCase();
  if (!text) return null;
  if (text === "midi" || text === "noon") return 12 * 60;
  if (text === "minuit" || text === "midnight") return 0;
  const pm = /p\.?\s*m\.?$/.test(text);
  const am = /a\.?\s*m\.?$/.test(text);
  text = text.replace(/[ap]\.?\s*m\.?$/, "").replace(/\s+/g, "");
  let hour: number;
  let minute: number;
  const separated = /^(\d{1,2})[h:.,](\d{0,2})(?:min)?$/.exec(text);
  const digits = /^(\d{1,4})$/.exec(text);
  if (separated) {
    hour = Number(separated[1]);
    minute = separated[2] === "" ? 0 : Number(separated[2]);
    if (separated[2].length === 1) minute *= 10;
  } else if (digits) {
    const token = digits[1]!;
    if (token.length <= 2) {
      hour = Number(token);
      minute = 0;
    } else if (token.length === 3) {
      hour = Number(token[0]);
      minute = Number(token.slice(1));
    } else {
      hour = Number(token.slice(0, 2));
      minute = Number(token.slice(2));
    }
  } else return undefined;
  if (pm && hour < 12) hour += 12;
  if (am && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return undefined;
  return hour * 60 + minute;
}

/** "HH:mm" on a 24-hour clock. */
export function clockValue(minutes: number): string {
  const at = ((minutes % DAY) + DAY) % DAY;
  return `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
}

/** Minutes from "H:mm" or "HH:mm". Undefined when it is not a clock time. */
export function minutesOfTime(value: string | undefined): number | undefined {
  const match = value ? /^(\d{1,2}):(\d{2})$/.exec(value.trim()) : null;
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return undefined;
  return hour * 60 + minute;
}

/** Minutes from a stored "HH:mm", or undefined when the value is not one. */
export function minutesOfClock(value: string): number | undefined {
  if (!/^\d{2}:\d{2}$/.test(value.trim())) return undefined;
  return minutesOfTime(value);
}

/** Every `step` minutes from `from` through `to`, plus `extra` where it falls between two steps. */
export function steppedMinutes(from: number, to: number, step: number, extra?: number): number[] {
  const size = Math.max(1, step);
  const slots: number[] = [];
  for (let at = from; at <= to; at += size) slots.push(at);
  if (extra !== undefined && extra >= from && extra <= to && (extra - from) % size !== 0) {
    slots.push(extra);
    slots.sort((left, right) => left - right);
  }
  return slots;
}

/** The quarter-hour nearest to this minute (24:00 wraps to midnight). */
export function nearestQuarter(minutes: number): number {
  return (Math.round(minutes / 15) * 15) % DAY;
}

/** French "9 h 30" / "21 h", English "9:30 AM", and the app language for every other locale. */
export function formatTimeOfDay(minutes: number, locale = activeLocale()): string {
  const at = ((minutes % DAY) + DAY) % DAY;
  const hour = Math.floor(at / 60);
  const minute = at % 60;
  const lang = locale.toLowerCase();
  if (lang === "fr" || lang.startsWith("fr-")) {
    return minute === 0 ? `${hour}${NBSP}h` : `${hour}${NBSP}h${NBSP}${String(minute).padStart(2, "0")}`;
  }
  if (lang === "en" || lang.startsWith("en-")) {
    const period = hour >= 12 ? "PM" : "AM";
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
  }
  return new Intl.DateTimeFormat(documentLanguage(locale), { hour: "numeric", minute: "2-digit" }).format(new Date(2000, 0, 1, hour, minute));
}

export interface TimeChoice {
  minutes: number;
  /** Typed off a quarter-hour, kept in the list where it falls. */
  typed: boolean;
  /** The quarter closest to an off-quarter typed time. */
  nearest: boolean;
  /** The value the field already holds, when it is not the typed or nearest row. */
  current: boolean;
}

/** Every quarter-hour, plus a typed time that is not on a quarter, in order. */
export function timeChoices(current: number | undefined, typed: number | null): TimeChoice[] {
  const extra = typed !== null && typed % 15 !== 0 ? typed : undefined;
  const minutes = steppedMinutes(0, DAY - 1, 15, extra);
  const near = extra === undefined ? -1 : nearestQuarter(extra);
  return minutes.map((value) => {
    const isTyped = extra !== undefined && value === extra;
    const isNearest = near === value && !isTyped;
    return {
      minutes: value,
      typed: isTyped,
      nearest: isNearest,
      current: value === current && !isTyped && !isNearest,
    };
  });
}

/** Where the keyboard starts: the typed time, or the quarter nearest the current one. */
export function highlightedIndex(current: number | undefined, typed: number | null): number {
  const choices = timeChoices(current, typed);
  if (typed !== null) {
    const at = choices.findIndex((choice) => choice.minutes === typed);
    if (at >= 0) return at;
  }
  const near = nearestQuarter(current ?? 0);
  const quarter = choices.findIndex((choice) => choice.minutes === near);
  return quarter >= 0 ? quarter : 0;
}

export interface TimeListPlace {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
}

const ROW = 32;
const EDGE = 8;

/** Where the open list sits: below the anchor, or above it when that side has more room. */
export function placeTimeList(
  box: { left: number; right: number; top: number; bottom: number; width: number },
  viewport: { width: number; height: number },
  options: { count: number; width: number; pad: number; listMax: number; flipAt?: number; matchTrigger?: boolean; inset?: number; rtl?: boolean },
): TimeListPlace {
  const inset = options.inset ?? 0;
  const width = Math.min(options.matchTrigger ? Math.max(box.width, options.width) : options.width, viewport.width - EDGE * 2);
  const want = Math.min(options.listMax, options.count * ROW + options.pad);
  const below = viewport.height - box.bottom - EDGE - inset;
  const above = box.top - EDGE - inset;
  const down = below >= (options.flipAt ?? want) || below >= above;
  const anchor = options.rtl ? box.right - width : box.left;
  const left = Math.max(EDGE, Math.min(anchor, viewport.width - width - EDGE));
  const maxHeight = Math.max(ROW * 3, Math.min(want, down ? below : above));
  return down
    ? { left, width, maxHeight, top: box.bottom + 4 }
    : { left, width, maxHeight, bottom: viewport.height - box.top + 4 };
}

/** The typed field uses a fixed width and opens down once 120px is free. The widget grows to its trigger. */
const LIST_KIND = {
  field: { width: 210, pad: 12, listMax: 232, flipAt: 120 as number | undefined, matchTrigger: false, inset: 0, rtl: false as boolean | "auto" },
  widget: { width: 168, pad: 10, listMax: ROW * 8 + 10, flipAt: undefined as number | undefined, matchTrigger: true, inset: 4, rtl: "auto" as boolean | "auto" },
};

/** Measures the list and keeps the active row in view. Both pickers call this. */
export function useTimeList(
  showing: boolean,
  anchor: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null>,
  count: number,
  active: number,
  kind: keyof typeof LIST_KIND,
): TimeListPlace | undefined {
  const spec = LIST_KIND[kind];
  const [place, setPlace] = useState<TimeListPlace>();
  useLayoutEffect(() => {
    if (!showing) return;
    const measure = (event?: Event) => {
      if (event?.target instanceof Node && list.current?.contains(event.target)) return;
      const node = anchor.current;
      if (!node || typeof window === "undefined") return;
      const box = node.getBoundingClientRect();
      const rtl = spec.rtl === "auto" ? getComputedStyle(node).direction === "rtl" : spec.rtl;
      setPlace(placeTimeList(box, { width: window.innerWidth, height: window.innerHeight }, {
        count, width: spec.width, pad: spec.pad, listMax: spec.listMax, flipAt: spec.flipAt, matchTrigger: spec.matchTrigger, inset: spec.inset, rtl,
      }));
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [showing, count, anchor, list, spec]);
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (!showing || !place) {
      opened.current = false;
      return;
    }
    const row = list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView?.({ block: opened.current ? "nearest" : "center" });
    opened.current = true;
  }, [showing, place, active, list]);
  return place;
}
