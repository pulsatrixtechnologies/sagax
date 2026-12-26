// A bot's pending wait or promised check-back on the routine calendar (#9814).
// Shown only: it is cancelled where it was made, never moved or edited here.
import { memo } from "react";
import { AlarmClock, Hourglass } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { niceTime } from "@/lib/schedule-label";
import type { CalendarWait } from "../../../shared/waits";

export const calendarWaitKindLabel = (wait: CalendarWait) => t(wait.kind === "check_back" ? "routineCalendar.checkBack" : "routineCalendar.waiting");
export const calendarWaitIcon = (wait: CalendarWait) => wait.kind === "check_back" ? AlarmClock : Hourglass;

export const CalendarWaitCard = memo(function CalendarWaitCard({ wait, at, botName, column, columns, reserveRight, hourHeight, titleOnly }: {
  wait: CalendarWait;
  at: number;
  botName?: string;
  column: number;
  columns: number;
  reserveRight: number;
  hourHeight: number;
  /** A narrow column: the label alone, the rest in the tooltip. */
  titleOnly: boolean;
}) {
  const Icon = calendarWaitIcon(wait);
  const meta = [niceTime(at), calendarWaitKindLabel(wait), botName].filter(Boolean).join(" · ");
  const time = new Date(at);
  return (
    <div
      data-event-card
      data-calendar-wait={wait.kind}
      title={`${wait.label}\n${meta}`}
      className={cn("absolute z-10 overflow-hidden rounded-md border border-dashed border-accent/60 bg-card text-left text-ink", titleOnly ? "px-1" : "px-2 py-0.5")}
      style={{
        left: `calc(${(column / columns) * 100}% + 2px)`,
        width: `calc(${100 / columns}% - ${4 + reserveRight}px)`,
        top: `${((time.getHours() * 60 + time.getMinutes()) / 60) * hourHeight}px`,
        height: `${Math.max(16, hourHeight / 2)}px`,
      }}
    >
      <div className="flex min-w-0 items-start gap-1.5">
        {/* the icon stays in a narrow column: with the dashed edge it tells a wait from a routine */}
        <Icon size={titleOnly ? 11 : 14} className="mt-0.5 shrink-0 text-ink-secondary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11px] font-semibold leading-tight">{wait.label}</div>
          {titleOnly ? <span className="sr-only">{meta}</span> : <div className="mt-0.5 truncate text-[11px] leading-tight text-ink-secondary">{meta}</div>}
        </div>
      </div>
    </div>
  );
});
