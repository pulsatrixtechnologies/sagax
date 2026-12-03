// One run opened in place in My profile's Run logs (#6181; the approved
// mock-up version 12, D-20261202-016): its views (Result, Steps, Conversation,
// Configuration) then its actions: Run again, Continue in the conversation,
// Routine and Check routine; Resume on a run that paused its routine. The
// blocks are the run's own (RoutineRunBlocks.tsx, RoutineConfiguration); the
// steps and the conversation come from the run's activity entry, and the
// Result is the run's whole report, loaded as the run's window loads it
// (useWholeReport): the list's record keeps only its first 2,000 characters.
// Continue in the conversation opens the bot's one conversation in the main
// chat area, never a panel beside the page (continueRoutineRunInConversation);
// a team goal opens its group chat.
import { Suspense, useState } from "react";
import { CalendarClock, Loader2, MessageSquareText } from "lucide-react";

import { PAGE_PRIMARY_SMALL_BUTTON, PageSegment } from "@/components/content-page";
import { t } from "@/lib/i18n";
import type { Routine, RoutineRun } from "@/lib/routines";
import { useShowThreads } from "@/lib/thread-preferences";
import { continueRoutineRunInConversation, type Bot, type Group } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { RoutineConfiguration } from "./RoutineConfiguration";
import { RoutineCheckButton, RoutineReadinessList, useRoutineReadiness } from "./RoutineReadiness";
import { RunAttention, RunResult, RunSteps, runThreadId, runWaitingItems } from "./RoutineRunBlocks";
import { ConnectedRunActivity, type RunView } from "./RoutineRunDetail";
import { RUN_LOG_PILL } from "./RunLogsProfile";
import { canRunRoutineNow, routineRunInFlight, RunNowButton } from "./RunNowButton";
import { useWholeReport } from "./useWholeReport";

export function RunLogDetail({ run: listed, runs, routine, bots, groups, config, viewerPrincipalId, onOpenRoutine, onOpenRoom }: {
  /** The run as the list holds it: its report may be a clip of the whole one. */
  run: RoutineRun;
  /** Every run the viewer sees: a queued run shows its place in its bot's queue. */
  runs: readonly RoutineRun[];
  /** Null: the routine was deleted since (the run stays, without Run again, Routine and Check routine). */
  routine: Routine | null;
  bots: Bot[];
  groups: Group[];
  config: Parameters<typeof canRunRoutineNow>[0];
  viewerPrincipalId: string | null;
  onOpenRoutine: (routine: Routine) => void;
  onOpenRoom: (id: string) => void;
}) {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const run = useWholeReport(listed, undefined, false);
  const [chosen, setChosen] = useState<RunView>("result");
  const readiness = useRoutineReadiness(routine?.id ?? "");
  const bot = bots.find((candidate) => candidate.id === run.botId);
  const live = ["queued", "running", "waiting"].includes(run.status);
  const editable = routine ? routine.canEdit !== false : false;
  const canRun = Boolean(routine && canRunRoutineNow(config, routine, bot));
  const room = run.target === "room-goal" ? groups.find((group) => group.id === run.groupId) : undefined;
  const openConversation = () => { if (bot) continueRoutineRunInConversation(dispatch, bot, run, showThreads); };
  return (
    <ConnectedRunActivity run={run}>{({ detail, error, waiting, conversation }) => {
      const threadId = runThreadId(run, detail);
      const hasConversation = Boolean(threadId && bot && !run.redacted);
      const views: RunView[] = ["result", "steps", ...(hasConversation ? ["conversation" as const] : []), "configuration"];
      const view = views.includes(chosen) ? chosen : "result";
      const label = (id: RunView) => id === "result" ? t("routineRun.result") : id === "steps" ? t("botPanel.activity.steps") : id === "conversation" ? t("activity.view.conversation") : t("routineRun.configuration");
      return (
        <div data-run-log-detail={run.id} className="flex min-w-0 flex-col gap-2.5 pl-11 @max-[560px]/profile:pl-0">
          <div className="flex min-w-0"><PageSegment label={t("activity.view.aria")} value={view} onChange={setChosen} data-run-views="" options={views.map((id) => ({ value: id, label: label(id), data: { "data-run-view": id } }))} /></div>
          {view === "result" && <div data-run-view-panel="result" className="flex min-w-0 flex-col gap-2.5">
            <RunAttention run={run} runs={runs} bots={bots} detail={detail} waitingItems={runWaitingItems(run, waiting, threadId)}
              onStop={editable ? () => dispatch({ type: "cancelRoutineRun", runId: run.id }) : undefined}
              onResume={routine && editable && !routine.enabled ? () => dispatch({ type: "updateRoutine", routineId: routine.id, patch: { enabled: true } }) : undefined} />
            <RunResult run={run} />
            {readiness.answer && <RoutineReadinessList checks={readiness.answer.checks} checkedAt={readiness.answer.checkedAt} />}
            {readiness.error && <p role="alert" className="text-[13px] text-danger">{readiness.error}</p>}
          </div>}
          {view === "steps" && <div data-run-view-panel="steps"><RunSteps run={run} detail={detail} detailError={error} /></div>}
          {view === "conversation" && threadId && bot && <div data-run-view-panel="conversation" className="flex h-[420px] min-w-0 flex-col overflow-hidden rounded-xl border border-hairline/50">
            <Suspense fallback={<div role="status" className="flex flex-1 items-center justify-center text-ink-secondary"><Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /></div>}>
              {conversation({ botId: run.botId, threadId, title: run.routineName }, openConversation)}
            </Suspense>
          </div>}
          {view === "configuration" && <div data-run-view-panel="configuration"><RoutineConfiguration routine={routine} run={run} bots={bots} groups={groups} viewerPrincipalId={viewerPrincipalId} compact /></div>}
          <div data-run-actions="" className="flex flex-wrap items-center gap-2">
            {/* #3294: hidden while a run of the routine is in flight, never greyed */}
            {!live && routine && canRun && !routineRunInFlight(runs, routine.id) && <span data-run-again="" className="contents"><RunNowButton routine={routine} bot={bot} retryLabel className={PAGE_PRIMARY_SMALL_BUTTON} /></span>}
            {run.target === "bot" && bot && !run.redacted && <button type="button" data-run-continue="" onClick={openConversation} className={RUN_LOG_PILL}><MessageSquareText size={13} aria-hidden="true" />{t("routineRun.continue")}</button>}
            {room && <button type="button" data-run-open-room="" onClick={() => onOpenRoom(room.id)} className={RUN_LOG_PILL}><MessageSquareText size={13} aria-hidden="true" />{t("routineCalendar.openGroupThread")}</button>}
            {routine && <button type="button" data-run-open-routine="" onClick={() => onOpenRoutine(routine)} className={RUN_LOG_PILL}><CalendarClock size={13} aria-hidden="true" />{t("routineRun.openRoutine")}</button>}
            {routine && canRun && <RoutineCheckButton control={readiness} className={RUN_LOG_PILL} />}
          </div>
        </div>
      );
    }}</ConnectedRunActivity>
  );
}
