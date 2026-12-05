import { memo, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { t } from "@/lib/i18n";
import { cachedDateFormat } from "@/lib/schedule-label";
const NARROW_WEEKDAY: Intl.DateTimeFormatOptions = { weekday: "narrow" };
const WEEKDAY_LABELS = ["M", "T", "W", "T", "F", "S", "S"];

function startOfMonth(value: number | Date) {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), 1);
}
function sameDay(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function moveMonth(date: Date, offset: number) {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

export interface MiniMonthProps {
  anchor: number;
  onSelect: (at: number) => void;
  /** The shown month, held by the sidebar when its header sits in the rail's fold row (MiniMonthHeader). */
  month?: Date;
  profile?: boolean;
}

/** The month title with its previous and next buttons: the rail's first row, beside the fold button. */
export function MiniMonthHeader({ month, onMove }: { month: Date; onMove: (offset: number) => void }) {
  const button = "flex size-7 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
  return (
    <div className="flex min-w-0 flex-1 items-center justify-between pl-2" data-mini-month-header="">
      <div className="truncate text-[13px] font-semibold text-ink">{cachedDateFormat(MONTH_OPTIONS).format(month)}</div>
      <div className="flex items-center gap-0.5">
        <button type="button" onClick={() => onMove(-1)} className={button} aria-label={t("routineCalendar.prevMonth")}><ChevronLeft size={15} aria-hidden="true" /></button>
        <button type="button" onClick={() => onMove(1)} className={button} aria-label={t("routineCalendar.nextMonth")}><ChevronRight size={15} aria-hidden="true" /></button>
      </div>
    </div>
  );
}

export { moveMonth, startOfMonth };

const MONTH_OPTIONS: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" };
const DAY_OPTIONS: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric", year: "numeric" };

/** A compact, Monday-first month picker for the calendar sidebar. Memoized:
 * it renders when the anchor or the shown month changes, never on a live
 * run frame (2026-11-02). */
export const MiniMonth = memo(function MiniMonth({ anchor, onSelect, month, profile = false }: MiniMonthProps) {
  const [ownMonth, setVisibleMonth] = useState(() => startOfMonth(anchor));
  const visibleMonth = month ?? ownMonth;

  useEffect(() => {
    setVisibleMonth(startOfMonth(anchor));
  }, [anchor]);

  const days = useMemo(() => {
    const first = startOfMonth(visibleMonth);
    const mondayOffset = (first.getDay() + 6) % 7;
    const gridStart = new Date(first);
    gridStart.setDate(first.getDate() - mondayOffset);

    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(gridStart);
      date.setDate(gridStart.getDate() + index);
      return date;
    });
  }, [visibleMonth]);

  const selected = new Date(anchor);
  const today = new Date();
  const monthLabel = cachedDateFormat(MONTH_OPTIONS).format(visibleMonth);
  const dayLabel = cachedDateFormat(DAY_OPTIONS);
  const weekdayLabels = profile ? days.slice(0, 7).map((day) => cachedDateFormat(NARROW_WEEKDAY).format(day)) : WEEKDAY_LABELS;

  return (
    <section aria-label={t("routineCalendar.mini")} className={profile ? "select-none px-3 py-2" : month ? "select-none pb-3 pl-3 pr-6 pt-1" : "select-none py-3 pl-3 pr-6"}>
      {profile && !month && <MiniMonthHeader month={visibleMonth} onMove={(offset) => setVisibleMonth((current) => moveMonth(current, offset))} />}
      {!profile && !month && (
      <div className="mb-2 flex items-center justify-between px-1">
        <div className="text-[13px] font-semibold text-ink">{monthLabel}</div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setVisibleMonth((month) => moveMonth(month, -1))}
            className="flex size-7 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            aria-label={t("routineCalendar.prevMonth")}
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setVisibleMonth((month) => moveMonth(month, 1))}
            className="flex size-7 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            aria-label={t("routineCalendar.nextMonth")}
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
      )}

      <div className="grid grid-cols-7" aria-hidden="true">
        {weekdayLabels.map((label, index) => (
          <div
            key={`${label}-${index}`}
            className="flex h-6 items-center justify-center text-[11px] font-medium text-ink-tertiary"
          >
            {label}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-y-0.5">
        {days.map((date) => {
          const isSelected = sameDay(date, selected);
          const isToday = sameDay(date, today);
          const isOutsideMonth = date.getMonth() !== visibleMonth.getMonth();
          const label = dayLabel.format(date);

          return (
            <button
              key={`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`}
              type="button"
              onClick={() => onSelect(date.getTime())}
              aria-label={label}
              aria-current={isToday ? "date" : undefined}
              aria-pressed={isSelected}
              className="group flex h-7 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <span
                className={`flex size-6 items-center justify-center rounded-full text-[11px] transition-colors ${
                  isSelected
                    ? "bg-accent font-semibold text-accent-ink shadow-sm"
                    : isToday
                      ? "font-semibold text-accent group-hover:bg-accent/12"
                      : isOutsideMonth
                        ? "text-ink-tertiary group-hover:bg-raised group-hover:text-ink"
                        : "text-ink group-hover:bg-raised"
                }`}
              >
                {date.getDate()}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
});
