import { createElement, type ComponentType, type ReactNode } from "react";
import { CalendarClock, ChevronLeft, ChevronRight, Clock3, FilterX, Hourglass, Video } from "lucide-react";

import { LimitMoveItems, type LimitMoves } from "@/components/automations/LimitMoveMenu";
import { PAGE_SELECT, PageBody, PageEmpty, PageMenu, PageMenuField, PageMenuItem, PageMenuSeparator } from "@/components/content-page";
import { CardRow, ProfileCard } from "@/components/profile-card";
import { CIRCLE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { t } from "@/lib/i18n";
import { resetTime, type ResetMarker } from "@/lib/limit-resets";
import { addDays, calendarRangeLabel, formatGmtOffset, startOfDay } from "@/lib/routine-calendar";
import { routineRunLabel } from "@/lib/routine-display";
import { cachedDateFormat, niceTime } from "@/lib/schedule-label";
import type { Bot, Group } from "@/state/store";
import type { CalendarEventItem, EventKind, EventSeed } from "../RoutineCalendarPage.tsx-parts/types";
import type { RoutinesPageModel } from "../RoutineCalendarPage.tsx-parts/useRoutinesPage";
import { CalendarSidebar } from "./CalendarSidebar";
import { calendarWaitIcon, calendarWaitKindLabel } from "./CalendarWaitCard";
import type { ResetDrop } from "./LimitResetMarkers";
import { RoutineWakeMenuSwitch, useRoutineWake } from "./RoutineWake";
import { BotFilterField } from "./RoutinesProfileMenus";

export type CalendarGridProps = {
  anchor: number;
  days: number;
  items: CalendarEventItem[];
  bots: Bot[];
  groups: Group[];
  onOpen: (item: CalendarEventItem) => void;
  onCreate: (seed: EventSeed) => void;
  onMove: (item: { kind: EventKind; id: string; at: number }, nextAt: number) => void;
  onResize: (item: CalendarEventItem, duration: number) => void;
  markers?: ResetMarker[];
  onDropOnReset?: (drop: ResetDrop, marker: ResetMarker) => void;
  pending?: { at: number; durationMinutes: number; kind: EventKind } | null;
  profile?: boolean;
};

export function RoutinesCalendarMenu({ m, scope, limits, query, onClear }: {
  m: RoutinesPageModel;
  scope: ReactNode;
  limits: Pick<LimitMoves, "moves" | "busy" | "move">;
  query: string;
  onClear: () => void;
}) {
  const wake = useRoutineWake();
  const count = m.activeFilters + Number(query.trim() !== "");
  return (
    <PageMenu name="automations" menuRef={m.navMenuRef} label={t("routineCalendar.filters")} badge={count || undefined}>
      <PageMenuField label={t("routineCalendar.scheduleRange")}>
        <select data-calendar-range="" value={m.viewDays} onChange={(event) => m.setView(Number(event.target.value) as 1 | 3 | 7)} className={PAGE_SELECT}>
          <option value="7">{t("routines.view.week")}</option>
          <option value="3">{t("routineCalendar.threeDays")}</option>
          <option value="1">{t("routines.view.day")}</option>
        </select>
      </PageMenuField>
      <BotFilterField value={m.botFilter} choices={m.botChoices} onChange={m.setBotFilter} />
      {scope}
      {count > 0 && <PageMenuItem icon={FilterX} data-routine-filter-reset="" onClick={onClear}>{t("routines.scope.reset")}</PageMenuItem>}
      <PageMenuSeparator />
      <PageMenuItem icon={CalendarClock} data-calendar-toggle-upcoming="" onClick={() => {
        m.setBotsOpen(!m.botsOpen);
        m.navMenuRef.current?.removeAttribute("open");
      }}>{t(m.botsOpen ? "routines.upcoming.hide" : "routines.upcoming.show")}</PageMenuItem>
      <LimitMoveItems {...limits} named />
      {wake && <RoutineWakeMenuSwitch wake={wake} />}
    </PageMenu>
  );
}

const dateOptions: Intl.DateTimeFormatOptions = { weekday: "long", month: "short", day: "numeric" };

function Agenda({ items, markers, bots, onOpen }: {
  items: CalendarEventItem[];
  markers: ResetMarker[];
  bots: Bot[];
  onOpen: CalendarGridProps["onOpen"];
}) {
  const entries = [
    ...items.map((item) => ({ at: item.at, item })),
    ...markers.map((marker) => ({ at: marker.at, marker })),
  ].sort((a, b) => a.at - b.at);
  const days = Map.groupBy(entries, (entry) => startOfDay(entry.at));
  const names = new Map(bots.map((bot) => [bot.id, bot.name]));
  return (
    <div data-calendar-agenda="" className="@min-[560px]/profile:hidden">
      {[...days].map(([day, entries]) => (
        <ProfileCard key={day} groupId="calendar-day" title={cachedDateFormat(dateOptions).format(day)}>
          {entries.map((entry) => {
            const time = niceTime(entry.at);
            if ("marker" in entry) {
              const { marker } = entry;
              return <CardRow key={marker.engine} rowId={marker.engine} icon={<Hourglass size={15} />} label={t("limits.marker", { engine: marker.name, time: resetTime(marker.at, marker.at) })} />;
            }
            const { item } = entry;
            if (item.kind === "wait") return <CardRow key={item.id} rowId={item.id} icon={createElement(calendarWaitIcon(item.wait), { size: 15 })}
              label={<span className="break-words text-[14px] font-medium leading-5 text-ink">{item.wait.label}</span>}
              state={[time, calendarWaitKindLabel(item.wait), names.get(item.wait.botId)].filter(Boolean).join(" · ")} />;
            if (item.kind === "call") return <CardRow key={item.id} rowId={item.id} icon={<Video size={15} />} label={item.call.name} state={[time, ...item.call.botIds.map((id) => names.get(id))].filter(Boolean).join(" · ")} onOpen={() => onOpen(item)} />;
            const botName = names.get(item.run?.botId ?? item.routine?.botId ?? "") ?? item.routine?.bot?.name;
            return <CardRow key={item.id} rowId={item.id} icon={<Clock3 size={15} />} label={item.run?.routineName ?? item.routine?.name ?? t("botPanel.coding.kind.routine")}
              state={[time, botName, item.run && routineRunLabel(item.run)].filter(Boolean).join(" · ")} onOpen={() => onOpen(item)} />;
          })}
        </ProfileCard>
      ))}
    </div>
  );
}

export function RoutinesProfileCalendar({ m, CalendarGrid, query, loading, error }: {
  m: RoutinesPageModel;
  CalendarGrid: ComponentType<CalendarGridProps>;
  query: string;
  loading: boolean;
  error: boolean;
}) {
  const { state, viewDays, rangeStart, markers, openGridItem, openCreate } = m;
  const search = query.trim().toLocaleLowerCase();
  const items = search ? m.items.filter((item) => {
    const name = item.kind === "call" ? item.call.name : item.kind === "wait" ? item.wait.label : item.run?.routineName ?? item.routine?.name;
    return name?.toLocaleLowerCase().includes(search);
  }) : m.items;
  const upcoming = search ? m.upcoming.filter((routine) => routine.name.toLocaleLowerCase().includes(search)) : m.upcoming;
  const step = (direction: number) => m.setAnchor((current) => addDays(current, direction * viewDays));
  return (
    <PageBody data-routines-body="calendar">
      <div data-routines-toolbar="" className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => step(-1)} className={CIRCLE_BUTTON} aria-label={t("routines.previous")}><ChevronLeft {...CIRCLE_ICON} aria-hidden="true" /></button>
        <button type="button" onClick={m.goToday} className="rounded-full bg-raised px-3 py-2 text-[13px] font-medium text-ink hover:bg-hover">{t("routines.today")}</button>
        <button type="button" onClick={() => step(1)} className={CIRCLE_BUTTON} aria-label={t("routines.next")}><ChevronRight {...CIRCLE_ICON} aria-hidden="true" /></button>
        <span data-automations-range="" className="text-[14px] font-medium text-ink">{calendarRangeLabel(rangeStart, viewDays)}</span>
        <span data-calendar-zone="" className="text-[12px] text-ink-secondary">{formatGmtOffset(-new Date(rangeStart).getTimezoneOffset())}</span>
      </div>
      {error ? <p role="alert" className="text-[13px] text-danger">{t("routines.loadError")}</p>
        : loading ? <p role="status" className="text-[13px] text-ink-secondary">{t("routines.loading")}</p>
        // M-20261208-075: an empty week is an empty grid, not a banner over it; only a search that finds nothing says so
        : items.length === 0 && search && <PageEmpty title={t("routinesOverview.noMatch")}>{t("routinesProfile.noMatchLine")}</PageEmpty>}
      <div className={m.botsOpen ? "grid min-w-0 gap-3 @min-[800px]/profile:grid-cols-[minmax(0,1fr)_220px]" : "grid min-w-0"}>
        <div className="min-w-0">
          <div className="hidden h-[440px] min-w-0 @min-[560px]/profile:flex">
            <CalendarGrid profile anchor={rangeStart} days={viewDays} items={items} bots={state.bots} groups={state.groups}
              onOpen={openGridItem} onCreate={openCreate} onMove={m.moveGridItem} onResize={m.resizeGridItem}
              markers={markers} onDropOnReset={m.dropGridReset} pending={m.pendingSlot} />
          </div>
          <Agenda items={items} markers={markers} bots={state.bots} onOpen={openGridItem} />
        </div>
        {m.botsOpen && <CalendarSidebar profile anchor={m.anchor} onSelectDate={m.selectSidebarDate} routines={upcoming}
          runs={m.inFlightRuns} bots={state.bots} viewerPrincipalId={m.viewerId} loading={loading && upcoming.length === 0}
          error={error} onOpenRoutine={m.openSidebarRoutine} filteredOut={m.filteredRoutines.length > 0} />}
      </div>
    </PageBody>
  );
}
