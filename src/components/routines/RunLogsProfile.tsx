// The Run logs of Routines inside My profile (#6181; the approved mock-up
// version 12, D-20261202-016): the runs by day (Today, Yesterday, a date),
// each day a card of rows: the run's state as an icon, the routine, one grey
// line (state, bot, when, what started it, how long), its cost, and Stop on a
// run in flight. A run opens in place (RunLogDetail), no window of its own.
// The filters, Mark all as read and Clear logs are in the toolbar's "⋯"
// (RunLogsMenu); the search is the toolbar's. What narrows the list is the
// Routines page's own (useRoutineLogFilters).
import type { ReactNode, RefObject } from "react";
import { CheckCheck, CircleAlert, CirclePause, Loader2, Square, Trash2 } from "lucide-react";

import { PAGE_SELECT, PageEmpty, PageMenu, PageMenuField, PageMenuItem, PageMenuSeparator, PageSection } from "@/components/content-page";
import { CardRow, PROFILE_CARD_ROWS } from "@/components/profile-card";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { isRoutineProblemRun, type RoutineRun, type RoutineRunStatusFilter } from "@/lib/routines";
import { routineAutoPausedText, routineDateTime, routineRunDuration, routineRunLabel, routineRunPreview, routineRunTime, routineRunTone } from "@/lib/routine-display";
import { niceTime } from "@/lib/schedule-label";
import { dayLabel, localDay } from "@/lib/transcript-derivations";
import { formatUsd } from "@/lib/usage";
import type { Bot } from "@/state/store";
import { ActivityStatusIcon } from "../bot-settings/ActivityCard";
import { PILL } from "../SettingsPrimitives";
import { BotFilterField } from "./RoutinesProfileMenus";
import { runActivityStatus } from "./RoutineRunDetail";
import { RoutineOwnerBadge } from "./RoutineScopeBar";
import { ROUTINE_LOG_PAGE, ROUTINE_LOG_STATUSES, type RoutineLogFilters, type RoutineLogPeriod } from "./useRoutineLogFilters";

/** A small quiet pill of a row or of a run's actions (Stop, Routine, Check routine). */
export const RUN_LOG_PILL = cn(PILL, "h-7 min-h-0 gap-1.5 px-3 text-[13px] leading-[18px]");

/** The Run logs' "⋯": Status, Routine, Bot, Period, whose routines, then Mark all as read and Clear logs. */
export function RunLogsMenu({ menuRef, filters, status, onStatus, routineId, onRoutine, scope, scopeActive = 0, unread, onMarkAllSeen, onClearLogs, canClear }: {
  menuRef: RefObject<HTMLDetailsElement | null>;
  filters: RoutineLogFilters;
  status: RoutineRunStatusFilter;
  onStatus: (status: RoutineRunStatusFilter) => void;
  routineId: string | undefined;
  onRoutine: (routineId: string | undefined) => void;
  /** Whose routines, Owner and Team (RoutineScopeBar), when the person has a scope to choose. */
  scope: ReactNode;
  /** How many of those narrow the log (an owner, a team): counted on the "⋯" with the log's own filters. */
  scopeActive?: number;
  /** A problem run is unread: Mark all as read shows. */
  unread: boolean;
  onMarkAllSeen: () => void;
  /** Asks first, then deletes every saved run the viewer may see. */
  onClearLogs: () => void;
  /** There is a saved run to clear. */
  canClear: boolean;
}) {
  const close = () => menuRef.current?.removeAttribute("open");
  const narrowed = (status !== "all" ? 1 : 0) + (routineId ? 1 : 0) + (filters.botId ? 1 : 0) + (filters.period !== "all" ? 1 : 0) + scopeActive;
  const first = () => filters.setLimit(ROUTINE_LOG_PAGE);
  return (
    <PageMenu name="logs" menuRef={menuRef} label={t("routinesProfile.more")} badge={narrowed || undefined}>
      <PageMenuField label={t("routines.scope.statusLabel")}>
        <select data-logs-status="" aria-label={t("routines.filterStatus")} value={status} onChange={(event) => { onStatus(event.target.value as RoutineRunStatusFilter); first(); }} className={PAGE_SELECT}>
          <option value="all">{t("routines.allStatuses")}</option>
          <option value="problems">{t("routines.status.problems")}</option>
          {ROUTINE_LOG_STATUSES.map((value) => <option key={value} value={value}>{t(`routines.status.${value}`)}</option>)}
        </select>
      </PageMenuField>
      {/* "All routines" is how a log narrowed to one routine shows every routine again */}
      {(filters.routineChoices.length > 1 || routineId) && <PageMenuField label={t("routinesOverview.col.routine")}>
        <select data-logs-routine aria-label={t("routines.logs.filterRoutine")} value={routineId ?? ""} onChange={(event) => { onRoutine(event.target.value || undefined); first(); }} className={PAGE_SELECT}>
          <option value="">{t("routines.logs.allRoutines")}</option>
          {filters.routineChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </PageMenuField>}
      {filters.botChoices.length > 1 && <BotFilterField value={filters.botId || "all"} choices={filters.botChoices} onChange={(next) => { filters.setBot(next === "all" ? "" : next); first(); }} />}
      <PageMenuField label={t("routines.logs.period")}>
        <select data-logs-period aria-label={t("routines.logs.period")} value={filters.period} onChange={(event) => { filters.setPeriod(event.target.value as RoutineLogPeriod); first(); }} className={PAGE_SELECT}>
          {(["all", "day", "week", "month"] as const).map((value) => <option key={value} value={value}>{t(`routines.logs.period.${value}`)}</option>)}
        </select>
      </PageMenuField>
      {scope}
      {(unread || canClear) && <PageMenuSeparator />}
      {unread && <PageMenuItem icon={CheckCheck} data-logs-mark-all="" onClick={() => { close(); onMarkAllSeen(); }}>{t("routines.markAllSeen")}</PageMenuItem>}
      {canClear && <PageMenuItem icon={Trash2} danger data-logs-clear="" onClick={() => { close(); onClearLogs(); }}>{t("routines.clearLogs")}</PageMenuItem>}
    </PageMenu>
  );
}

/** The runs by day, each one a row that opens in place. */
export function RunLogsList({ filters, runs, bots, ownerOf, viewerPrincipalId, loading, error, routineId, onClearRoutine, now = Date.now(), openId, onToggle, canStop, onStop, detail }: {
  filters: RoutineLogFilters;
  /** Every run the page holds in its scope, before the log's own filters: none means nothing ran yet. */
  runs: readonly RoutineRun[];
  bots: readonly Bot[];
  /** A wider scope: the owner and bot of a run's routine; the owner is shown when it is not the viewer. */
  ownerOf?: (run: RoutineRun) => { owner?: { id: string; name: string; avatarUrl?: string }; bot?: { id: string; name: string } } | undefined;
  viewerPrincipalId?: string | null;
  loading: boolean;
  error: boolean;
  routineId: string | undefined;
  onClearRoutine: () => void;
  now?: number;
  /** The run open in place. */
  openId: string | null;
  onToggle: (run: RoutineRun) => void;
  canStop: (run: RoutineRun) => boolean;
  onStop: (run: RoutineRun) => void;
  /** The open run's views and actions. */
  detail: (run: RoutineRun) => ReactNode;
}) {
  const { filtered, limit } = filters;
  const today = localDay(now);
  const days = new Map<number, RoutineRun[]>();
  for (const run of filtered.slice(0, limit)) {
    const day = localDay(routineRunTime(run));
    const list = days.get(day);
    if (list) list.push(run); else days.set(day, [run]);
  }
  return (
    <section data-run-logs="" aria-label={t("routines.logs")} className="flex min-w-0 flex-col gap-3">
      {error && <p role="alert" className="flex items-center gap-2 rounded-xl bg-danger/10 p-3 text-[13px] text-danger"><CircleAlert size={14} aria-hidden="true" />{t("routines.loadError")}</p>}
      {loading && <p role="status" className="flex items-center gap-2 px-1 text-[13px] text-ink-secondary"><Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("routines.loading")}</p>}
      {!loading && !error && filtered.length === 0 && (runs.length === 0
        ? <PageEmpty>{t("routines.noRuns")}</PageEmpty>
        : <PageEmpty title={t("routines.noMatchingRuns")} action={routineId ? <button type="button" data-logs-show-all="" onClick={onClearRoutine} className={RUN_LOG_PILL}>{t("routines.showAll")}</button> : undefined}>{routineId ? t("routines.filteredRoutine") : null}</PageEmpty>)}
      {[...days].map(([day, list]) => (
        <PageSection key={day} title={dayLabel(routineRunTime(list[0]!), today)} count={list.length} data-run-logs-day={String(day)}>
          <div className={PROFILE_CARD_ROWS}>
            {list.map((run) => {
              const about = ownerOf?.(run);
              const owner = about?.owner;
              const otherOwner = owner?.id && owner.id.toLowerCase() !== viewerPrincipalId?.toLowerCase() ? owner : null;
              const unread = isRoutineProblemRun(run) && !run.seenAt;
              const open = openId === run.id;
              const cost = run.cost != null && run.cost > 0 ? formatUsd(run.cost) : null;
              const duration = routineRunDuration(run, now);
              return (
                <div key={run.id} data-run-log-row={run.id} data-run-open={open ? "" : undefined}>
                  <CardRow rowId={run.id} icon={<ActivityStatusIcon status={runActivityStatus(run)} size={16} />} label={run.routineName} expanded={open} onOpen={() => onToggle(run)}
                    state={<>
                      {unread && <span data-run-unread="" title={t("routines.unread")} className="mr-1.5 rounded-full bg-danger/25 px-[7px] text-[11px] leading-4 text-danger">{t("routinesProfile.unreadBadge")}</span>}
                      <span className={routineRunTone(run)}>{routineRunLabel(run)}</span>
                      {otherOwner && <> · <RoutineOwnerBadge owner={otherOwner} size={14} className="align-middle" /></>}
                      {" · "}{bots.find((candidate) => candidate.id === run.botId)?.name ?? (about?.bot?.name || t("routines.unavailableBot"))}
                      {" · "}<time dateTime={new Date(run.scheduledFor).toISOString()} title={routineDateTime(run.scheduledFor)}>{niceTime(run.scheduledFor)}</time>
                      {" · "}{t(`routines.trigger.${run.triggerSource ?? (run.manual ? "manual" : "schedule")}`)}
                      {duration && <> · {duration}</>}
                    </>}
                    meta={cost || canStop(run) ? <>
                      {cost && <span data-run-cost="" title={t("routineRun.cost")} className="tabular-nums">{cost}</span>}
                      {canStop(run) && <button type="button" data-run-stop="" onClick={() => onStop(run)} className={RUN_LOG_PILL}><Square size={11} aria-hidden="true" fill="currentColor" />{t("routineRun.stop")}</button>}
                    </> : undefined}>
                    {open ? detail(run) : <>
                      <p data-log-preview className={cn("truncate pl-11 text-[13px] leading-5", run.error && run.status !== "waiting" ? "text-danger" : "text-ink-secondary")}>{routineRunPreview(run) || t("routines.noOutput")}</p>
                      {run.autoPaused && <p data-run-auto-paused className="mt-1 flex items-center gap-1.5 pl-11 text-[13px] font-medium leading-5 text-warning"><CirclePause size={13} aria-hidden="true" />{routineAutoPausedText(run.autoPaused.failures)}</p>}
                    </>}
                  </CardRow>
                </div>
              );
            })}
          </div>
        </PageSection>
      ))}
      {filtered.length > limit && <div className="mt-1 flex justify-center"><button type="button" data-logs-more="" onClick={() => filters.setLimit(limit + ROUTINE_LOG_PAGE)} className={RUN_LOG_PILL}>{t("routines.loadMore")}</button></div>}
    </section>
  );
}
