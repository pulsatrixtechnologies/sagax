import { RunActivityState } from "./RunActivityState";
export { useRunActivity } from "./RunActivityState";
// One routine run, the way a person reads it (2026-10-29): a state header
// (running, completed, failed, waiting for them), how long it took and what
// it cost; what waits on them first, answerable in place; then the result
// rendered as Markdown (tables included); then the steps, grouped and folded;
// and the actions to intervene: reply, stop, run again, continue in the
// conversation, open where it reported. The instructions it ran with and the
// routine's settings sit in Configuration. A run of a deleted routine keeps
// all of it, minus Run again.
//
// Wide (WIDE_PX and more): the state, the result and the actions at the
// left; Steps, the live Conversation and Configuration as tabs at the right.
// Narrow: one column, Steps and Configuration folded under the result.
// The steps and the conversation come from the run's activity entry
// (GET /api/bots/:id/activity/item?runId=, the same one History shows).
import { lazy, Suspense, useState, type ReactNode } from "react";
import { CalendarClock, History, Loader2, MessageSquareText, RotateCcw, Square } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { type Bot, type Group } from "@/state/store";
import type { Routine, RoutineRun } from "@/lib/routines";
import { waitsOnTeammates } from "../../../shared/routines";
import { type BotActivityDetail, type BotActivityStatus } from "@/lib/bot-activity";
import { routineDateTime, routineRunLabel, routineRunProblems, routineRunTone } from "@/lib/routine-display";
import { formatUsd } from "@/lib/usage";
import { TaskComposer } from "../task/TaskComposer";
import { activityJobStage, TaskStatusHeader } from "../task/TaskStatusHeader";
import { waitingKind } from "../task/WaitingOnYou";
import { type WaitingItem } from "@/lib/use-waiting-cards";
import { activityChip } from "../bot-settings/ActivityWindow";
import { PILL, PRIMARY_PILL } from "../SettingsPrimitives";
import { RoutineConfiguration } from "./RoutineConfiguration";
import { RunAttention, RunFold, RunResult, RunSteps, runThreadId, runWaitingItems } from "./RoutineRunBlocks";

const ActivityConversation = lazy(() => import("../bot-settings/ActivityConversation"));
/** From this width the run shows its result and its steps side by side. */
export const RUN_WIDE_PX = 720;

/** A run's status in the activity icon's words. */
export function runActivityStatus(run: Pick<RoutineRun, "status" | "waitingOn" | "attention">): BotActivityStatus {
  switch (run.status) {
    case "queued": return "queued";
    case "running": return "running";
    case "waiting": return waitsOnTeammates(run) ? "running" : "waiting";
    case "failed": case "missed": return "failed";
    case "cancelled": return "stopped";
    // 2026-11-03 (owner report: "Blocked" beside a green check).
    case "blocked": return "blocked";
    default: return "finished";
  }
}

export type RunView = "result" | "steps" | "conversation" | "configuration";

export function RoutineRunDetail({ run, runs, routine, bots, groups = [], viewerPrincipalId, now = Date.now(), wide = false, detail = null, detailError = false, waiting = [], onOpenThread, editable = true, canRunAgain = false, inFlight = false, working = false, canContinue = false, onReply, onStop, onRunAgain, onResume, onContinue, onOpenRoutine, onLogs, renderConversation, error }: {
  run: RoutineRun;
  /** Every run the viewer sees: a queued run shows its place in its bot's
   * queue (2026-11-01). */
  runs?: readonly RoutineRun[];
  /** Null: the routine was deleted since (the run stays, #1567). */
  routine: Routine | null;
  bots: Bot[];
  groups?: Group[];
  viewerPrincipalId?: string | null;
  now?: number;
  wide?: boolean;
  detail?: BotActivityDetail | null;
  detailError?: boolean;
  /** The open approvals and questions of the run's thread (useWaitingCards),
   * answered in place with the conversation's own cards. */
  waiting?: readonly WaitingItem[];
  onOpenThread?: (botId: string, threadId: string) => void;
  /** The viewer may stop this run (its routine's canEdit). */
  editable?: boolean;
  canRunAgain?: boolean;
  /** Another run of the routine is in flight: Run again waits. */
  inFlight?: boolean;
  working?: boolean;
  canContinue?: boolean;
  /** A message into the run (an answer while it waits, a nudge while it runs). */
  onReply?: (text: string) => Promise<void>;
  onStop?: () => void;
  onRunAgain?: () => void;
  /** 2026-10-26: this failure paused the routine; turn it back on. */
  onResume?: () => void;
  onContinue?: () => void;
  /** The routine's own page (absent for a deleted routine). */
  onOpenRoutine?: () => void;
  onLogs?: () => void;
  renderConversation?: (target: { botId: string; threadId: string; title: string }) => ReactNode;
  error?: string;
}) {
  // The task header uses the waiting status to word the reason.
  const status = run.status === "waiting" ? "waiting" : runActivityStatus(run);
  const live = ["queued", "running", "waiting"].includes(run.status);
  const bot = bots.find((candidate) => candidate.id === run.botId);
  const isRoomGoal = run.target === "room-goal";
  const group = groups.find((candidate) => candidate.id === run.groupId);
  const cost = run.cost != null && run.cost > 0 ? formatUsd(run.cost) : null;
  const threadId = runThreadId(run, detail);
  const steps = detail?.steps ?? [];
  const hasConversation = Boolean(threadId && renderConversation && !run.redacted);
  const views: RunView[] = wide ? ["steps", ...(hasConversation ? ["conversation" as const] : []), "configuration"] : [];
  // The waiting card sits at the left, answerable there: the steps open
  // first, the conversation one tab away.
  const [chosen, setChosen] = useState<RunView>("steps");
  const view = views.includes(chosen) ? chosen : views[0];
  const canReply = Boolean(onReply && live && threadId && editable && !run.redacted);

  const teamWait = run.status === "waiting" && !run.redacted && waitsOnTeammates(run);
  const waitingItems = runWaitingItems(run, waiting, threadId, onOpenThread);
  // Quiet destructive: icon + label, not a loud red pill (Grok Bot bar).
  const stopButton = live && editable && onStop
    ? <button type="button" data-run-stop onClick={onStop} disabled={working} title={t("routineRun.stop")} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[12.5px] text-danger hover:bg-danger/10 disabled:opacity-50">{working ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Square size={12} aria-hidden="true" fill="currentColor" />}{t("routineRun.stop")}</button>
    : null;

  // The head is the task sheet's own (TaskStatusHeader): the bot's pill,
  // the routine's name, the state in words with its time. Under it, what
  // only a run has: when it was due, what started it, its cost, and that
  // its routine is gone.
  const waitingFor = waitingKind(waitingItems) ?? (teamWait ? "teammates" : undefined);
  const header = (
    <div data-run-state={run.status} className="flex flex-col gap-1.5">
      <TaskStatusHeader
        title={run.routineName}
        titleId={`run-title-${run.id}`}
        bot={bot}
        botName={bot ? undefined : routine?.bot?.name ?? t("routines.unavailableBot")}
        status={status}
        startedAt={run.startedAt ?? run.scheduledFor}
        endedAt={run.finishedAt}
        now={now}
        waitingFor={waitingFor}
        stage={activityJobStage(status, waitingFor)}
        actions={stopButton}
        // The dialog's own head already names the routine.
        className="px-0 pb-0 pr-0 pt-0 [&_h2]:sr-only"
      />
      <div data-run-meta className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-ink-secondary">
        {(run.quiet || run.goalStatus || run.retried || run.status === "missed" || run.status === "blocked" || routineRunProblems(run)) && <><span data-run-state-label className={cn("font-medium", routineRunTone(run))}>{routineRunLabel(run)}</span><span aria-hidden="true">·</span></>}
        <time dateTime={new Date(run.scheduledFor).toISOString()}>{routineDateTime(run.scheduledFor)}</time>
        <span aria-hidden="true">·</span>
        <span>{t(`routines.trigger.${run.triggerSource ?? (run.manual ? "manual" : "schedule")}`)}</span>
        {cost && <><span aria-hidden="true">·</span><span data-run-cost title={t("routineRun.cost")}>{cost}</span></>}
        {isRoomGoal && group && <><span aria-hidden="true">·</span><span>{t("routineCalendar.teamGoalIn", { name: group.name })}</span></>}
        {!routine && <span data-deleted-routine className="rounded-full bg-raised px-2 py-0.5 text-[11.5px] text-ink-secondary" title={t("routineRun.deletedHelp")}>{t("routineCalendar.deletedRoutine")}</span>}
      </div>
    </div>
  );

  const attention = <RunAttention run={run} runs={runs} bots={bots} detail={detail} waitingItems={waitingItems} working={working} error={error} onStop={onStop} onResume={onResume} onOpenThread={onOpenThread} />;
  const result = <RunResult run={run} />;
  const stepsBlock = <RunSteps run={run} detail={detail} detailError={detailError} />;

  const configuration = <RoutineConfiguration routine={routine} run={run} bots={bots} groups={groups} viewerPrincipalId={viewerPrincipalId} compact={!wide} />;

  // A message into the run: an answer while it waits, a nudge while it
  // works. The task sheet's composer, at the bottom where a composer sits.
  const composer = canReply ? <div className="shrink-0 px-4 pb-1 pt-2"><TaskComposer key={run.id} onSend={onReply!} /></div> : null;
  const footer = (
    <div data-run-actions className="flex flex-wrap items-center gap-2 border-t border-hairline/40 bg-app px-4 py-3">
      {canContinue && onContinue && <button type="button" data-run-continue onClick={onContinue} title={isRoomGoal ? t("routineCalendar.openGroupThread") : t("routineRun.continue")} className={cn(PRIMARY_PILL, "gap-1.5")}><MessageSquareText size={13} aria-hidden="true" />{isRoomGoal ? t("routineCalendar.openGroupThread") : t("routineRun.continue")}</button>}
      {/* #3294: hidden while a run is in flight, never greyed */}
      {!live && canRunAgain && onRunAgain && !inFlight && <button type="button" data-run-again onClick={onRunAgain} disabled={working} title={t("routineRun.runAgain")} className={cn(PILL, "gap-1.5")}>{working ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <RotateCcw size={13} aria-hidden="true" />}{t("routineRun.runAgain")}</button>}
      <div className="ml-auto flex items-center gap-1">
        {routine && onOpenRoutine && <button type="button" data-run-open-routine onClick={onOpenRoutine} title={t("routineRun.openRoutine")} className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12px] text-ink-secondary hover:bg-raised hover:text-ink"><CalendarClock size={13} aria-hidden="true" />{t("routineRun.openRoutine")}</button>}
        {onLogs && <button type="button" data-run-logs onClick={onLogs} title={t("routines.logs")} className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12px] text-ink-secondary hover:bg-raised hover:text-ink"><History size={13} aria-hidden="true" />{t("routines.logs")}</button>}
      </div>
    </div>
  );

  if (wide) {
    return (
      <div data-routine-run-detail="columns" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(320px,5fr)_minmax(0,6fr)] overflow-hidden">
          <div data-run-main className="flex min-h-0 flex-col gap-3 overflow-y-auto border-r border-hairline/40 px-5 py-4">
            {header}
            {attention}
            {result}
          </div>
          <div data-run-side className="flex min-h-0 min-w-0 flex-col">
            <div role="tablist" aria-label={t("activity.view.aria")} className="flex shrink-0 gap-1 px-5 pb-2 pt-4">
              {views.map((id) => (
                <button key={id} type="button" role="tab" id={`run-view-${id}`} aria-selected={view === id} aria-controls="run-view-panel" data-run-view={id} onClick={() => setChosen(id)} className={activityChip(view === id)}>
                  {id === "conversation" && live && <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />}
                  {id === "steps" ? t("botPanel.activity.steps") : id === "conversation" ? t("activity.view.conversation") : t("routineRun.configuration")}
                  {id === "steps" && steps.length > 0 && <span className="rounded-full bg-raised px-1.5 text-[10.5px] text-ink-secondary">{steps.length}</span>}
                </button>
              ))}
            </div>
            {view === "conversation" && threadId && renderConversation ? (
              <div id="run-view-panel" role="tabpanel" aria-labelledby="run-view-conversation" className="flex min-h-0 flex-1 flex-col border-t border-hairline/40">
                <Suspense fallback={<div role="status" className="flex flex-1 items-center justify-center text-ink-secondary"><Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /></div>}>
                  {renderConversation({ botId: run.botId, threadId, title: run.routineName })}
                </Suspense>
              </div>
            ) : (
              <div id="run-view-panel" role="tabpanel" aria-labelledby={`run-view-${view}`} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-2">
                {view === "configuration" ? configuration : stepsBlock}
              </div>
            )}
          </div>
        </div>
        {composer}
        {footer}
      </div>
    );
  }
  return (
    <div data-routine-run-detail="single" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
        {header}
        {attention}
        {result}
        <RunFold id="steps" label={t("botPanel.activity.steps")} count={steps.length || undefined} defaultOpen={run.status === "failed" || run.status === "running"}>{stepsBlock}</RunFold>
        <RunFold id="configuration" label={t("routineRun.configuration")}>{configuration}</RunFold>
      </div>
      {composer}
      {footer}
    </div>
  );
}

/** Steps and conversation wired to the live server. */
export function ConnectedRunActivity({ run, children }: { run: RoutineRun; children: (activity: { detail: BotActivityDetail | null; error: boolean; reload: () => Promise<void>; waiting: WaitingItem[]; conversation: (target: { botId: string; threadId: string; title: string }, onOpenInMain: () => void) => ReactNode }) => ReactNode }) {
  const conversation = (target: { botId: string; threadId: string; title: string }, onOpenInMain: () => void) => (
    <ActivityConversation key={target.threadId} {...target} onOpenInMain={onOpenInMain} />
  );
  return <RunActivityState run={run}>{(activity) => children({ ...activity, conversation })}</RunActivityState>;
}
