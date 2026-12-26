// A bot's pending wait or promised check-back on the routine calendar (#9814).
// Shown only: it is cancelled where it was made, never moved or edited here.
// Focusing or tapping a card shows its details; it does nothing else.
import { memo, useEffect, useRef, useState } from "react";
import { AlarmClock, Hourglass } from "lucide-react";

import { AnchoredPopover } from "@/components/AnchoredPopover";
import { MENU_BOX, MENU_ROW_SHAPE } from "@/components/menu-look";
import { cardSpan } from "@/lib/calendar-day-layout";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { niceTime } from "@/lib/schedule-label";
import type { CalendarWait } from "../../../shared/waits";

export const calendarWaitKindLabel = (wait: CalendarWait) => t(wait.kind === "check_back" ? "routineCalendar.checkBack" : "routineCalendar.waiting");
export const calendarWaitIcon = (wait: CalendarWait) => wait.kind === "check_back" ? AlarmClock : Hourglass;

const calendarWaitMeta = (wait: CalendarWait, at: number, botName?: string) =>
  [niceTime(at), calendarWaitKindLabel(wait), botName].filter(Boolean).join(" · ");

export const CalendarWaitCard = memo(function CalendarWaitCard({ wait, at, botName, column, columns, reserveRight, edge, hourHeight, titleOnly }: {
  wait: CalendarWait;
  at: number;
  botName?: string;
  column: number;
  columns: number;
  reserveRight: number;
  edge?: number;
  hourHeight: number;
  /** A narrow column: the label alone, the rest in the details. */
  titleOnly: boolean;
}) {
  const Icon = calendarWaitIcon(wait);
  const meta = calendarWaitMeta(wait, at, botName);
  const time = new Date(at);
  const card = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // the details hang off the card: once it is scrolled out of the calendar they would hang off nothing
  useEffect(() => {
    if (!open) return;
    const closeWhenGone = () => {
      const grid = card.current?.closest("[data-calendar-scroll]");
      if (!card.current || !grid) return;
      const box = card.current.getBoundingClientRect();
      const view = grid.getBoundingClientRect();
      // the day names stay on top of the grid
      const top = Math.max(0, grid.querySelector('[role="columnheader"]')?.getBoundingClientRect().bottom ?? view.top);
      if (box.bottom <= top || box.top >= Math.min(view.bottom, window.innerHeight)) setOpen(false);
    };
    window.addEventListener("scroll", closeWhenGone, true);
    return () => window.removeEventListener("scroll", closeWhenGone, true);
  }, [open]);
  return (
    <>
      <button
        ref={card}
        type="button"
        data-event-card
        data-calendar-wait={wait.kind}
        title={`${wait.label}\n${meta}`}
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onPointerDown={(event) => event.stopPropagation()}
        // a touch browser may not focus a tapped button: focus it, so that leaving it closes the details
        onClick={(event) => { event.stopPropagation(); event.currentTarget.focus(); setOpen(true); }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !open) return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }}
        className={cn("absolute z-10 flex flex-col overflow-hidden rounded-md border border-dashed border-accent/60 bg-card text-left text-ink focus:z-20 focus:outline-none focus:ring-2 focus:ring-accent", titleOnly ? "px-1" : "px-2")}
        style={{
          ...cardSpan(column, columns, reserveRight, edge),
          top: `${((time.getHours() * 60 + time.getMinutes()) / 60) * hourHeight}px`,
          height: `${Math.max(16, hourHeight / 2)}px`,
        }}
      >
        <span className="flex w-full min-w-0 items-center gap-1.5">
          {/* the icon stays in a narrow column: with the dashed edge it tells a wait from a routine */}
          <Icon size={titleOnly ? 11 : 13} className="shrink-0 text-ink-secondary" aria-hidden="true" />
          <span data-calendar-wait-line="" className="flex min-w-0 flex-1 items-baseline gap-2 text-[11px] leading-4">
            <span className="min-w-0 truncate font-semibold">{wait.label}</span>
            {titleOnly ? <span className="sr-only">{meta}</span> : <span className="max-w-[65%] shrink-0 truncate text-ink-secondary">{meta}</span>}
          </span>
        </span>
      </button>
      {open && (
        <AnchoredPopover anchorRef={card} role="tooltip" data-calendar-wait-details="" onPointerDown={(event) => event.stopPropagation()} className={cn(MENU_BOX, "w-max max-w-[min(280px,calc(100vw-16px))] px-3 py-2 text-[13px] leading-5")}>
          <div className="break-words font-medium text-ink">{wait.label}</div>
          <div className="break-words text-ink-secondary">{meta}</div>
        </AnchoredPopover>
      )}
    </>
  );
});

/** A wait in the "+N" menu: there to be read, so no hover and nothing to press. */
export function CalendarWaitMenuRow({ wait, at, botName }: { wait: CalendarWait; at: number; botName?: string }) {
  const Icon = calendarWaitIcon(wait);
  return (
    <div role="menuitem" aria-disabled="true" data-calendar-wait-row="" className={cn(MENU_ROW_SHAPE, "h-auto items-start py-1.5 text-ink")}>
      <Icon size={14} className="mt-[3px] shrink-0 text-ink-secondary" aria-hidden="true" />
      <span data-calendar-wait-row-text="" className="flex min-w-0 flex-1 flex-col">
        <span className="break-words">{wait.label}</span>
        <span className="break-words text-[12px] leading-4 text-ink-secondary">{calendarWaitMeta(wait, at, botName)}</span>
      </span>
    </div>
  );
}
