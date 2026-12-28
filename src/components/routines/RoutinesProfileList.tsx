// The List of Routines inside My profile (#6181; the approved mock-up version
// 12, D-20261202-016): three figures for the chosen period (the runs, how many
// succeeded, how many failed with "View" opening the Run logs on them), then
// the routines grouped by next run (Today, Later; the default here), by bot,
// by folder or not at all, each group a label with its count over a card of
// rows (RoutineCardRow.tsx), then the scheduled calls. The data is the
// Overview tab's (useRoutineOverviewData), and the bot and folder groupings
// are the Routines table's own (RoutineGroupedTable), so folders, drag and
// drop and every menu behave as they do there.
import { RoutineStatistics, useStatisticsBelow } from "./RoutineListControls";
import { useCallback, useState, useMemo, useRef, type ReactNode } from "react";
import { api } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { ownsRoutine } from "@/lib/routine-folders-across-bots";
import { setRoutineSelection } from "@/lib/routine-toggle";
import { ChevronRight, Video } from "lucide-react";

import { PAGE_PRIMARY_SMALL_BUTTON, PageEmpty, PageSection } from "@/components/content-page";
import { EmptyState } from "@/components/EmptyState";
import { RollingNumber } from "@/components/RollingNumber";
import { CardRow, ProfileCard } from "@/components/profile-card";
import type { CalendarCall } from "@/lib/calendar-calls";
import { t } from "@/lib/i18n";
import type { Routine, RoutineRun } from "@/lib/routines";
import { runFigures, runsInPeriod, type RunsPeriod } from "@/lib/routine-figures";
import { collapsedRoutineGroups, botGroupKey, folderGroupKey, type RoutineListGroupBy } from "@/lib/routine-grouping";
import { routineRowsByNextRun, type RoutineTableRow } from "@/lib/routine-table";
import { scheduleLabel } from "@/lib/schedule-label";
import type { Bot } from "@/state/store";
import { RoutineRow, RoutineRowsCard } from "./RoutineCardRow";
import type { WebhookTrigger } from "@/lib/webhooks";
import { useFiledTriggers } from "./TriggerFolder";
import { RoutineGroupedTable } from "./RoutineGroupedTable";
import { RoutineRowMenuConnected } from "./RoutineRowMenu";
import { RoutineTableHead, type RowMenu, type RowProps } from "./RoutineTable";
import { useRoutineOverviewData } from "./useRoutineOverviewData";

const FIGURE = "min-w-0 px-[18px] py-3.5";
// On a phone the label wraps instead of being cut: its period ("last 7 days") is what the figure is about.
const FIGURE_LABEL = "block truncate text-[13px] leading-5 text-ink-secondary @max-[560px]/profile:whitespace-normal";
const FIGURE_VALUE = "text-[22px] font-medium leading-8 tabular-nums text-ink";

/** The three figures of the period: the runs, the share that succeeded, the ones that failed. The older runs of a
 * longer period are on their way: say so, never figures of the days already held. */
export function RoutineFigures({ runs, now, period, loading, onFailedRuns }: { runs: readonly RoutineRun[]; now: number; period: RunsPeriod; loading: boolean; onFailedRuns: (period: RunsPeriod) => void }) {
  const figures = useMemo(() => runFigures(runsInPeriod(runs, period, now)), [runs, period, now]);
  return (
    <section data-routines-runs="" aria-label={t("routinesOverview.runs")} aria-busy={loading || undefined}
      className="grid grid-cols-3 rounded-2xl border border-hairline/50 bg-card @max-[560px]/profile:grid-cols-2">
      <div data-routines-figure="total" className={FIGURE}>
        <span className={FIGURE_LABEL}>{t(`routinesProfile.runs.${period}`)}</span>
        <strong className={FIGURE_VALUE}>{loading ? <span role="status" data-routines-figures-loading="" aria-label={t("routines.loading")}>…</span> : <RollingNumber value={figures.total} />}</strong>
      </div>
      <div data-routines-figure="rate" className={`${FIGURE} border-l border-hairline/50`}>
        <span className={FIGURE_LABEL}>{t("routinesProfile.succeeded")}</span>
        <strong className={FIGURE_VALUE}>{loading ? "…" : <RollingNumber value={figures.rate === null ? "-" : `${figures.rate}%`} />}</strong>
        {!loading && figures.total > 0 && <span className="block text-[12px] leading-4 text-ink-tertiary">{figures.total === 1 ? t("routinesProfile.succeededOfOne", { succeeded: figures.succeeded }) : t("routinesProfile.succeededOf", { succeeded: figures.succeeded, total: figures.total })}</span>}
      </div>
      <div data-routines-figure="failed" className={`${FIGURE} border-l border-hairline/50 @max-[560px]/profile:col-span-2 @max-[560px]/profile:border-l-0 @max-[560px]/profile:border-t`}>
        <span className={FIGURE_LABEL}>{t("routinesProfile.failed")}</span>
        <span className="flex items-baseline gap-2">
          <strong className={`${FIGURE_VALUE} ${!loading && figures.failed > 0 ? "text-danger" : ""}`}>{loading ? "…" : <RollingNumber value={figures.failed} />}</strong>
          {!loading && figures.failed > 0 && <button type="button" data-routines-failed-runs title={t("routineCalendar.openProblemLogs")} aria-label={t("routinesOverview.viewFailed")} onClick={() => onFailedRuns(period)}
            className="inline-flex items-center gap-0.5 rounded-md text-[13px] leading-5 text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">{t("routinesProfile.view")}<ChevronRight size={13} aria-hidden="true" /></button>}
        </span>
      </div>
    </section>
  );
}

export interface RoutinesProfileListProps {
  /** The routines in the page's scope and bot filter, and the runs in the same scope. */
  routines: readonly Routine[];
  runs: readonly RoutineRun[];
  inFlightRuns: readonly RoutineRun[];
  /** Every routine of the person, before any scope, filter or search: a folder action reaches all of a bot's routines. */
  allRoutines: readonly Routine[];
  trendRuns?: readonly RoutineRun[];
  bots: readonly Bot[];
  viewerPrincipalId: string | null;
  loading: boolean;
  error: boolean;
  query: string;
  period: RunsPeriod;
  webhooks?: readonly WebhookTrigger[];
  groupBy: RoutineListGroupBy;
  /** The scheduled calls the bot filter leaves (none on a remote client). */
  calls: readonly CalendarCall[];
  now?: number;
  onOpen: (routine: Routine) => void;
  onOpenRun: (run: RoutineRun) => void;
  onOpenCall: (call: CalendarCall) => void;
  onRowMenu: RowMenu;
  onCreate: () => void;
  onCreateInGroup: (botId: string, folder?: string) => void;
  onDuplicate: (routine: Routine) => void;
  onViewRuns: (routine: Routine) => void;
  openRoomOf: (routine: Routine) => (() => void) | undefined;
  /** A routine's Move to folder entries (its bot's folders). */
  moveTargets: (routine: Routine) => Array<{ key: string; label: string; onSelect: () => void }>;
  renamingId: string | null;
  onRenameStart: (routine: Routine) => void;
  onRenameSave: (routine: Routine, name: string) => void;
  onRenameCancel: () => void;
  onFailedRuns: (period: RunsPeriod) => void;
}

export function RoutinesProfileList(props: RoutinesProfileListProps) {
  const { routines, runs, allRoutines, trendRuns, bots, viewerPrincipalId, loading, error, query, period, groupBy, calls, onCreate, renamingId } = props;
  const triggers = useFiledTriggers(query, bots, props.webhooks);
  const { now, rows, loadingFigures } = useRoutineOverviewData({ routines, runs, bots, trendRuns, now: props.now, query, period });
  const dispatch = useStoreDispatch();
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ ids: Set<string>; enabled: boolean }>();
  const own = (row: Routine) => ownsRoutine(row, bots, viewerPrincipalId);
  const [collapsed, setCollapsed] = useState(() => collapsedRoutineGroups(viewerPrincipalId));
  const shown = rows.map(row => row.routine).filter(row => own(row)
    && !(groupBy === "bot" && collapsed.has(botGroupKey(row.botId)))
    && !(groupBy === "folder" && collapsed.has(folderGroupKey(row.folder ?? null))));

  const change = async (selection: Routine[], enabled: boolean, restoring = false) => {
    setBusy(true);
    try {
      const changed = await setRoutineSelection(selection, enabled, api, dispatch);
      if (restoring) {
        const succeeded = new Set(changed);
        const retry = selection.filter(row => row.enabled !== enabled && !succeeded.has(row.id));
        setUndo(retry.length ? { ids: new Set(retry.map(row => row.id)), enabled } : undefined);
      }
      else if (changed.length) setUndo({ ids: new Set(changed), enabled: !enabled });
    } finally { setBusy(false); }
  };
  // Row handlers that keep their identity, so a run event redraws only the rows whose data changed.
  const latest = useRef(props);
  latest.current = props;
  const stable = useMemo(() => ({
    onOpen: (routine: Routine) => latest.current.onOpen(routine),
    onOpenRun: (run: RoutineRun) => latest.current.onOpenRun(run),
    onRenameStart: (routine: Routine) => latest.current.onRenameStart(routine),
    onRenameSave: (routine: Routine, name: string) => latest.current.onRenameSave(routine, name),
    onRenameCancel: () => latest.current.onRenameCancel(),
  }), []);
  const onRowMenu = useCallback<RowMenu>((routine, at, trigger) => latest.current.onRowMenu(routine, at, trigger), []);
  const menuItems = useCallback<NonNullable<RowProps["menuItems"]>>((routine, close) => {
    const live = latest.current;
    return <RoutineRowMenuConnected routine={routine} close={close} onOpen={() => live.onOpen(routine)} onDuplicate={() => live.onDuplicate(routine)} onRename={() => live.onRenameStart(routine)}
      onViewRuns={() => live.onViewRuns(routine)} onOpenRoom={live.openRoomOf(routine)} moveTo={live.moveTargets(routine)} />;
  }, []);
  const { inFlightRuns } = props;
  const groups = useMemo(() => groupBy === "next" ? routineRowsByNextRun(rows, inFlightRuns, now) : null, [groupBy, rows, inFlightRuns, now]);
  const table = (label: string, group: readonly RoutineTableRow[], data?: string): ReactNode => group.length > 0 && (
    <PageSection title={label} count={group.length} {...(data ? { "data-routines-group": data } : {})}>
      <div role="table" aria-label={`${t("routines.list")}: ${label}`}>
        <RoutineTableHead />
        <RoutineRowsCard>{group.map((row) => <RoutineRow key={row.routine.id} row={row} now={now} viewerPrincipalId={viewerPrincipalId} onOpen={stable.onOpen} onOpenRun={stable.onOpenRun} onRowMenu={onRowMenu} menuItems={menuItems}
          renaming={renamingId === row.routine.id} onRenameStart={stable.onRenameStart} onRenameSave={stable.onRenameSave} onRenameCancel={stable.onRenameCancel} />)}</RoutineRowsCard>
      </div>
    </PageSection>
  );
  const below = useStatisticsBelow();
  const statistics = (
    <RoutineStatistics>
      <RoutineFigures runs={runs} now={now} period={period} loading={loadingFigures} onFailedRuns={props.onFailedRuns} />
    </RoutineStatistics>
  );
  return <>
    {!below && statistics}
    <div data-routines-table="" data-routines-grouping={groupBy} className="flex min-w-0 flex-col gap-3">
      {(shown.length > 0 || undo) && <div className="flex flex-wrap justify-end gap-2">
        {shown.some(row => row.enabled) && <button type="button" className="ui-button ui-button-sm" disabled={busy} onClick={() => void change(shown, false)}>{t("routines.pauseShown")}</button>}
        {shown.some(row => !row.enabled) && <button type="button" className="ui-button ui-button-sm" disabled={busy} onClick={() => void change(shown, true)}>{t("routines.resumeShown")}</button>}
        {undo && <button type="button" className="ui-button ui-button-sm" disabled={busy} onClick={() => void change(allRoutines.filter(row => undo.ids.has(row.id) && own(row)), undo.enabled, true)}>{t("common.undo")}</button>}
      </div>}
      {error && <div role="alert" className="rounded-xl bg-danger/10 p-3 text-[13px] text-danger">{t("routines.loadError")}</div>}
      {loading && rows.length === 0 && <p role="status" className="px-1 text-[13px] text-ink-secondary">{t("routines.loading")}</p>}
      {rows.length > 0 || (groupBy === "folder" && triggers.length > 0)
        ? groups ? <>{table(t("routines.today"), groups.today, "today")}{table(t("routinesProfile.later"), groups.later, "later")}</>
          : groupBy === "bot" || groupBy === "folder"
            ? <div className="mt-3"><RoutineGroupedTable triggers={triggers} groupBy={groupBy} onCollapseChange={setCollapsed} rows={rows} allRoutines={allRoutines} runs={runs} bots={bots} now={now} viewerPrincipalId={viewerPrincipalId}
                onOpen={stable.onOpen} onOpenRun={stable.onOpenRun} onCreate={props.onCreateInGroup} onDuplicate={props.onDuplicate} onViewRuns={props.onViewRuns} openRoomOf={props.openRoomOf}
                renamingId={renamingId} onRenameStart={stable.onRenameStart} onRenameSave={stable.onRenameSave} onRenameCancel={stable.onRenameCancel} /></div>
            : table(t("routineCalendar.scheduledRoutines"), rows, "all")
        : !loading && !error && (routines.length === 0
          ? <EmptyState pageEmpty art="routine" title={t("routines.empty")} action={{ label: t("routinesOverview.new"), onClick: onCreate, className: PAGE_PRIMARY_SMALL_BUTTON, "data-routines-empty-new": "" }}>{t("routinesProfile.emptyLine")}</EmptyState>
          : <PageEmpty title={t("routinesOverview.noMatch")}>{t("routinesProfile.noMatchLine")}</PageEmpty>)}
    </div>
    {below && statistics}
    {calls.length > 0 && <div data-routines-calls=""><ProfileCard title={t("routineCalendar.scheduledCalls")} groupId="routines-calls">
      {calls.map((call) => <CardRow key={call.id} rowId={call.id} icon={<Video />} label={call.name} onOpen={() => props.onOpenCall(call)}
        state={[scheduleLabel(call.schedule), call.botIds.map((id) => bots.find((bot) => bot.id === id)?.name).filter(Boolean).join(", ")].filter(Boolean).join(" · ")} />)}
    </ProfileCard></div>}
  </>;
}
