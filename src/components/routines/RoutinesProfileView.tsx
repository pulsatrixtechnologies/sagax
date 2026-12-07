// Routines inside My profile's frame (#6181, lot L7 of #6129; the approved
// mock-up version 12, D-20261202-016): the List and the Run logs. One title
// row with the page's ONE primary action ("+ New routine"), one toolbar (List,
// Calendar, Run logs with its red badge; the search; the round "⋯" holding
// what is used less often), then the content. It is the Routines page's own
// model (useRoutinesPage): the same filters, the same actions, the same
// editors and panels; only the drawing changes, from the shared blocks
// (content-page.tsx, profile-card.tsx).
//
// Each tab is a view of the profile (src/lib/profile-views.ts), so the store
// opens it: the Calendar uses the same schedule model, and
// Webhooks is the Webhooks view (D-20261202-019). A run of the Run logs opens
// in place; from the List, a run still opens in the main chat area. Escape
// and Cmd+[ close that run before they leave the view (useProfileInnerBack).
// The frame's round close does what the page's own close did (back to the
// Team map when it opened from there, else the chat), so the page draws none.
import { useEffect, useRef, useState, type ComponentType } from "react";
import { CalendarDays, CircleAlert, X } from "lucide-react";

import { LimitMovedNote, useLimitMoves } from "@/components/automations/LimitMoveMenu";
import { PageBody, PageEmpty, PageHeader, PageSearch, PageSegment } from "@/components/content-page";
import { atLocalTime } from "@/lib/routine-calendar";
import type { CalendarCall } from "@/lib/calendar-calls";
import { t } from "@/lib/i18n";
import type { RunsPeriod } from "@/lib/routine-figures";
import { folderMoveTargets, moveRoutinesToFolder } from "@/lib/routine-folder-actions";
import { routineListGroupBy, saveRoutineListGroupBy, type RoutineListGroupBy } from "@/lib/routine-grouping";
import { isRoutineProblemRun, type Routine, type RoutineRun } from "@/lib/routines";
import { useStoreSelector } from "@/state/store-selector";
import { currentProfileView } from "@/state/store/reduce-profile";
import { TriggersPanel } from "../TriggersPanel";
import { routineEditorAt } from "../RoutineCalendarPage.tsx-parts/helpers";
import { RoutineProfileDetail } from "./RoutineProfileDetail";
import { useProfileInnerBack } from "../my-profile/ProfileViewFrame";
import { RoutinesPagePanels, type RoutinesPanelsChrome } from "../RoutineCalendarPage.tsx-parts/RoutinesPagePanels";
import type { RoutinesPageModel } from "../RoutineCalendarPage.tsx-parts/useRoutinesPage";
import { RoutineAwayBanner } from "./RoutineAwayBanner";
import { RoutineFolderMenuNotice, useRoutineFolderMenu } from "./RoutineFolderMenu";
import { RoutineMenuPortal, RoutineRowMenuConnected } from "./RoutineRowMenu";
import { RoutineScopeBar } from "./RoutineScopeBar";
import { RoutinesCalendarMenu, RoutinesProfileCalendar, type CalendarGridProps } from "./RoutinesProfileCalendar";
import { RoutinesProfileList } from "./RoutinesProfileList";
import { NewRoutineMenu, RoutinesListMenu } from "./RoutinesProfileMenus";
import { RunLogDetail } from "./RunLogDetail";
import { RunLogsList, RunLogsMenu } from "./RunLogsProfile";
import { ROUTINE_LOG_PAGE, useRoutineLogFilters } from "./useRoutineLogFilters";

type Tab = "list" | "calendar" | "logs";
const TAB_VIEW = { list: "routines", calendar: "routines-calendar", logs: "routines-logs" } as const;

export function RoutinesProfileView({ m, chrome }: { m: RoutinesPageModel; chrome: RoutinesPanelsChrome & { CalendarGrid: ComponentType<CalendarGridProps> } }) {
  const {
    onOpenRoom, state, dispatch, advanced, routinesOnly, newMenuRef, navMenuRef, section, scoped,
    botFilter, setBotFilter, routineFilter, setRoutineFilter, statusFilter, setStatusFilter, calls, setSelected,
    error, setError, visibleBots, scopedRoutines, scopedRuns, botChoices, running, unseenFailures,
    filteredRoutines, inFlightRuns, filteredRuns, routineOwnerOf, clearLogs, rowMenu, setRowMenu, renamingId, setRenamingId, viewerId,
    createInGroup, closeRowMenu, duplicateRoutine, renameRoutine, openRoutine, openRun, markRunSeen, openRoomOf, openCreate,
    scopeShown, overviewShown, hideStatus, activeFilters, logScopeFilters, clearFilters, editor, setEditor, liveSelected,
  } = m;
  const view = useStoreSelector(currentProfileView);
  const routineId = state.routinesFocus.routineId ?? state.routinesFocus.editRoutineId;
  const logs = section === "logs";
  const calendar = m.calendarGrid;
  const webhooksBack = useRef<(() => boolean) | null>(null);
  const [query, setQuery] = useState("");
  const [calendarQuery, setCalendarQuery] = useState("");
  const [period, setPeriod] = useState<RunsPeriod>("week");
  const [groupBy, setGroupByState] = useState<RoutineListGroupBy>(() => routineListGroupBy(viewerId));
  const setGroupBy = (next: RoutineListGroupBy) => { setGroupByState(next); saveRoutineListGroupBy(viewerId, next); };
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const limits = useLimitMoves(botFilter, () => navMenuRef.current?.removeAttribute("open"));
  const folders = useRoutineFolderMenu({ routines: state.routines, bots: visibleBots, viewerId, onCreated: () => setGroupBy("folder") });
  const logFilters = useRoutineLogFilters({
    runs: filteredRuns, bots: state.bots, ownerOf: routineOwnerOf, routineId: routineFilter, status: statusFilter,
    botId: botFilter === "all" ? "" : botFilter, onBotChange: (next) => { setBotFilter(next || "all"); setRoutineFilter(undefined); },
    botChoices, initialPeriod: state.routinesFocus.period,
  });
  // A link or a button opened the page again (another routine's runs, the failed runs of a period): the log starts
  // over on what it named, as the Routines page's log does. Never on the first draw: the log already starts there,
  // and a run pressed before this effect ran would close again.
  const focus = state.routinesFocus;
  const { setQuery: setLogQuery, setLimit: setLogLimit, setPeriod: setLogPeriod } = logFilters;
  const drawnFor = useRef(focus.nonce);
  useEffect(() => {
    if (drawnFor.current === focus.nonce) return;
    drawnFor.current = focus.nonce;
    setLogQuery("");
    setLogLimit(ROUTINE_LOG_PAGE);
    setLogPeriod(focus.period ?? "all");
    setOpenRunId(null);
  }, [focus.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  // A folder step left half way does not wait in the menu for its next opening.
  const { step: folderStep, setStep: setFolderStep } = folders;
  useEffect(() => {
    const menu = navMenuRef.current;
    if (!menu || !folderStep) return;
    const onToggle = () => { if (!menu.open) setFolderStep(null); };
    menu.addEventListener("toggle", onToggle);
    return () => menu.removeEventListener("toggle", onToggle);
  }, [navMenuRef, folderStep, setFolderStep]);

  // The badge's own press opens the log on the problem runs; the segment's press that follows it opens nothing more.
  const badgePressed = useRef(false);
  const selectTab = (next: Tab) => {
    if (next === "logs" && badgePressed.current) { badgePressed.current = false; return; }
    dispatch({ type: "showProfile", view: TAB_VIEW[next] });
  };
  const openProblemLogs = () => { badgePressed.current = true; dispatch({ type: "showRoutines", section: "logs", runStatus: "problems" }); };
  const toList = () => { if (logs) dispatch({ type: "showProfile", view: "routines" }); };
  const viewRuns = (routine: Routine) => dispatch({ type: "showRoutines", section: "logs", routineId: routine.id });
  const moveTargets = (routine: Routine) => folderMoveTargets(routine, state.routineFolders?.[routine.botId] ?? [], (folder) => void moveRoutinesToFolder(dispatch, routine.botId, [routine], folder));
  const openCall = (call: CalendarCall) => setSelected({ kind: "call", id: call.id, at: call.schedule.type === "once" ? call.schedule.at : atLocalTime(Date.now(), call.schedule.time), durationMinutes: call.durationMinutes, call });
  const toggleRun = (run: RoutineRun) => {
    const opening = openRunId !== run.id;
    setOpenRunId(opening ? run.id : null);
    if (opening) markRunSeen(run);
  };
  // Escape and Cmd+[ close the editor, open run or selected detail before leaving the view.
  useProfileInnerBack(() => {
    if (view === "routines-webhooks") return webhooksBack.current?.() ?? false;
    if (editor) { setEditor(null); return true; }
    if (logs && openRunId) { setOpenRunId(null); return true; }
    if (liveSelected) { setSelected(null); return true; }
    return false;
  });
  // The app's own confirmation (ConfirmProvider): it sits above the frame, so its Escape cancels it and nothing else.
  const confirmClearLogs = async () => {
    if (await m.confirm({ title: t("routines.clearLogsTitle"), body: t("routines.clearLogsBody"), confirmLabel: t("routines.clearLogsConfirm"), tone: "danger" })) clearLogs();
  };
  const loading = (scoped.live ? state.routinesLoadState === "loading" : scoped.loading);
  const loadError = scoped.live ? state.routinesLoadState === "error" : Boolean(scoped.error);
  const changeScope = (next: typeof scoped.prefs) => { scoped.setPrefs(next); setRoutineFilter(undefined); };
  const scopeFields = scopeShown ? <RoutineScopeBar stacked prefs={scoped.prefs} allowed={scoped.allowed} teams={scoped.facets.teams} owners={scoped.facets.owners} advanced={logs ? advanced : advanced || overviewShown} hideStatus={hideStatus} viewerPrincipalId={viewerId} onChange={changeScope} /> : null;
  const shownCalls = routinesOnly ? [] : calls.filter((call) => botFilter === "all" || call.botIds.includes(botFilter));

  if (view === "routines-webhooks") return <TriggersPanel backRef={webhooksBack} bots={visibleBots} />;
  if (view === "routine-detail") {
    const fromScope = scopedRoutines.find((entry) => entry.id === routineId);
    const routine = fromScope ?? state.routines.find((entry) => entry.id === routineId);
    if (!routine) return <>
      <PageHeader name="routine-detail" icon={CalendarDays} title={t("routines.drawer.label")} />
      <PageBody><PageEmpty>{t(loadError ? "routines.loadError" : loading ? "routines.loading" : "chat.routineToggle.unavailable")}</PageEmpty></PageBody>
    </>;
    const runs = scoped.live || !fromScope ? state.routineRuns : scopedRuns;
    const group = state.groups.find((entry) => entry.id === routine.groupId);
    return <>
      <RoutineProfileDetail key={routine.id} routine={routine} bot={state.bots.find((bot) => bot.id === routine.botId)} groupName={group?.name}
        runs={runs} onOpenRun={openRun} onDuplicate={() => duplicateRoutine(routine)} onOpenGroup={openRoomOf(routine)}
        onViewLogs={() => viewRuns(routine)} moveTo={moveTargets(routine)}
        onEdit={() => setEditor({ kind: "routine", at: routineEditorAt(routine), durationMinutes: routine.durationMinutes, botIds: [routine.botId], routine, mode: "edit" })} />
      {editor && <RoutinesPagePanels m={m} chrome={chrome} />}
    </>;
  }

  const subtitle = <>
    {logs ? t("routinesProfile.logsSubtitle") : t("routinesProfile.subtitle")}
    {running > 0 && <>{" · "}<span role="status" data-automations-running="" className="whitespace-nowrap text-accent">● {t("routinesOverview.trend.running", { count: running })}</span></>}
    {limits.moved && <>{" · "}<LimitMovedNote className="inline-flex items-center gap-1 whitespace-nowrap" /></>}
  </>;
  return (
    <>
      <PageHeader
        name="automations"
        icon={CalendarDays}
        title={t("sidebar.nav.automations")}
        subtitle={subtitle}
        titleProps={{ "data-tour": "automations-page" }}
        actions={<NewRoutineMenu menuRef={newMenuRef} composing={m.quick !== null}
          onTask={() => { toList(); openCreate({ kind: "routine" }); }}
          onCall={routinesOnly ? undefined : () => { toList(); openCreate({ kind: "call" }); }}
          onWebhook={routinesOnly || visibleBots.length === 0 ? undefined : () => {
            m.setQuick(null);
            dispatch({ type: "showProfile", view: "routines-webhooks" });
          }} />}
        primary={<>
          <PageSegment<Tab> label={t("routines.view.label")} value={logs ? "logs" : calendar ? "calendar" : "list"} onChange={selectTab} data-routines-tabs="" options={[
            { value: "list", label: t("routinesProfile.tab.list"), data: { "data-page-tab": "list" } },
            { value: "calendar", label: t("connectApps.capabilities.calendar"), data: { "data-page-tab": "calendar" } },
            { value: "logs", label: t("routines.logs"), title: t("routines.logsHint"), data: { "data-page-tab": "logs" }, badge: unseenFailures, badgeLabel: t("routineCalendar.openProblemLogs"), onBadge: openProblemLogs },
          ]} />
          {logs
            ? <PageSearch value={logFilters.query} onChange={(next) => { logFilters.setQuery(next); logFilters.setLimit(ROUTINE_LOG_PAGE); }} placeholder={t("routines.searchLogs")} label={t("routines.searchLogs")} data-logs-search="" />
            : <PageSearch value={calendar ? calendarQuery : query} onChange={calendar ? setCalendarQuery : setQuery} placeholder={t("routinesOverview.search")} label={t("routinesOverview.search")} data-routines-search="" />}
          {logs
            ? <RunLogsMenu menuRef={navMenuRef} filters={logFilters} status={statusFilter} onStatus={setStatusFilter} routineId={routineFilter} onRoutine={setRoutineFilter} scope={scopeFields} scopeActive={logScopeFilters}
                unread={filteredRuns.some((run) => isRoutineProblemRun(run) && !run.seenAt)}
                onMarkAllSeen={() => dispatch({ type: "markAllRoutineRunsSeen" })} onClearLogs={() => void confirmClearLogs()} canClear={filteredRuns.length > 0} />
            : calendar ? <RoutinesCalendarMenu m={m} scope={scopeFields} limits={limits} query={calendarQuery} onClear={() => { clearFilters(); setCalendarQuery(""); }} />
            : <RoutinesListMenu menuRef={navMenuRef} scope={scopeFields} botFilter={botFilter} botChoices={botChoices} onBot={(next) => { setBotFilter(next); setRoutineFilter(undefined); }}
                groupBy={groupBy} onGroupBy={setGroupBy} period={period} onPeriod={setPeriod} activeFilters={activeFilters} onClear={clearFilters}
                onWebhooks={routinesOnly ? undefined : () => dispatch({ type: "showProfile", view: "routines-webhooks" })} folders={folders} limits={limits} />}
        </>}
        below={(error || (scopeShown && scoped.error)) ? <div className="mb-3 flex flex-col items-start gap-1.5">
          {scopeShown && scoped.error && <p role="alert" className="text-[13px] leading-5 text-danger">{t("routines.scope.loadError")}</p>}
          {error && <button type="button" onClick={() => setError("")} className="flex items-center gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-left text-[12px] text-danger"><CircleAlert size={12} aria-hidden="true" />{error}<X size={12} aria-hidden="true" /></button>}
        </div> : undefined}
      />
      {logs ? (
        <PageBody data-routines-body="logs">
          <RunLogsList filters={logFilters} runs={filteredRuns} bots={state.bots} ownerOf={routineOwnerOf} viewerPrincipalId={viewerId}
            loading={loading && filteredRuns.length === 0} error={loadError} routineId={routineFilter} onClearRoutine={() => setRoutineFilter(undefined)}
            openId={openRunId} onToggle={toggleRun}
            canStop={(run) => ["queued", "running", "waiting"].includes(run.status) && !run.redacted && routineOwnerOf(run)?.canEdit !== false}
            onStop={(run) => dispatch({ type: "cancelRoutineRun", runId: run.id })}
            detail={(run) => <RunLogDetail run={run} runs={scopedRuns} routine={scopedRoutines.find((routine) => routine.id === run.routineId) ?? state.routines.find((routine) => routine.id === run.routineId) ?? null}
              bots={state.bots} groups={state.groups} config={state.config} viewerPrincipalId={viewerId} onOpenRoutine={openRoutine} onOpenRoom={onOpenRoom} />} />
        </PageBody>
      ) : calendar ? (
        <RoutinesProfileCalendar m={m} CalendarGrid={chrome.CalendarGrid} query={calendarQuery} loading={loading && m.items.length === 0} error={loadError} />
      ) : (
        <PageBody data-routines-body="list">
          <RoutineAwayBanner routines={state.routines} dispatch={dispatch} />
          <RoutineFolderMenuNotice control={folders} />
          <RoutinesProfileList routines={filteredRoutines} runs={botFilter === "all" ? scopedRuns : scopedRuns.filter((run) => run.botId === botFilter)} allRoutines={state.routines} trendRuns={state.routineTrendRuns}
            bots={state.bots} viewerPrincipalId={viewerId} loading={loading && filteredRoutines.length === 0} error={loadError}
            inFlightRuns={inFlightRuns} query={query} period={period} groupBy={groupBy} calls={shownCalls}
            onOpen={openRoutine} onOpenRun={openRun} onOpenCall={openCall} onRowMenu={(routine, at, trigger) => setRowMenu({ routine, x: at.x, y: at.y, trigger })}
            onCreate={() => openCreate({ kind: "routine" })} onCreateInGroup={createInGroup} onDuplicate={duplicateRoutine} onViewRuns={viewRuns} openRoomOf={openRoomOf} moveTargets={moveTargets}
            renamingId={renamingId} onRenameStart={(routine) => setRenamingId(routine.id)} onRenameSave={renameRoutine} onRenameCancel={() => setRenamingId(null)}
            onFailedRuns={(failedPeriod) => dispatch({ type: "showRoutines", section: "logs", runStatus: "problems", period: failedPeriod })} />
          {/* a right click on a row (or Shift+F10): the row's menu at the pointer */}
          {rowMenu && <RoutineMenuPortal x={rowMenu.x} y={rowMenu.y} kind="row" label={rowMenu.routine.name} onClose={closeRowMenu}>
            <RoutineRowMenuConnected routine={rowMenu.routine} close={closeRowMenu} onOpen={() => openRoutine(rowMenu.routine)} onDuplicate={() => duplicateRoutine(rowMenu.routine)} onRename={() => setRenamingId(rowMenu.routine.id)}
              onViewRuns={() => viewRuns(rowMenu.routine)} onOpenRoom={openRoomOf(rowMenu.routine)} moveTo={moveTargets(rowMenu.routine)} />
          </RoutineMenuPortal>}
        </PageBody>
      )}
      <RoutinesPagePanels m={m} chrome={chrome} />
    </>
  );
}
