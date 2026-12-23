// The blocks of one routine run (moved out of RoutineRunDetail.tsx so the run's
// sheet and My profile's Run logs, where a run opens in place, draw the same
// ones, #6181): what waits on the person and what went wrong (RunAttention),
// the result as Markdown (RunResult) and the steps with the files touched
// (RunSteps). Each reads the run; nothing here decides a layout.
import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, CircleAlert, CirclePlay, FileText, Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { type Bot } from "@/state/store";
import type { RoutineRun } from "@/lib/routines";
import { waitsOnTeammates } from "../../../shared/routines";
import { type BotActivityDetail } from "@/lib/bot-activity";
import { routineAutoPausedText, routineQueuePosition, routineResultText, routineRunBlockedLine, routineRunError, routineRunProblems } from "@/lib/routine-display";
import { RunResultDetails, TeammateThreadLinks } from "../RoutineRunCard";
import { ChatMarkdown } from "../ChatMarkdown";
import { StepBoundary, stepFallbackText } from "../MessageBoundary";
import { ActivityStepGroups } from "../task/ActivityStepGroups";
import { ActivityFileButton } from "../task/ActivityFileButton";
import { useWaitingNotPinned, WaitingOnYou, type WaitingNote } from "../task/WaitingOnYou";
import { type WaitingItem } from "@/lib/use-waiting-cards";
import { RoutineReadinessList, routineReadinessLine } from "./RoutineReadiness";

export function RunFold({ id, label, count, defaultOpen = false, children }: { id: string; label: string; count?: number; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section data-run-fold={id} className="border-t border-hairline/40 pt-3">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls={`run-fold-${id}`} className="flex w-full items-center gap-1.5 text-left text-[13px] font-medium text-ink hover:text-accent-text">
        {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        {label}
        {count !== undefined && <span className="rounded-full bg-raised px-1.5 text-[10.5px] text-ink-secondary">{count}</span>}
      </button>
      {open && <div id={`run-fold-${id}`} className="mt-3">{children}</div>}
    </section>
  );
}

/** The thread a run works in: its activity's, else the run's own. */
export function runThreadId(run: Pick<RoutineRun, "threadId" | "executionThreadId">, detail: BotActivityDetail | null): string | undefined {
  return detail?.threadId ?? run.threadId ?? run.executionThreadId;
}

/** What waits on the person: the thread's own cards when they could be
 * read, else what the run says it waits on (its attention line). */
export function runWaitingItems(run: RoutineRun, waiting: readonly WaitingItem[], threadId: string | undefined, onOpenThread?: (botId: string, threadId: string) => void): readonly (WaitingItem | WaitingNote)[] {
  return run.status !== "waiting" || run.redacted ? []
    : waiting.length > 0 ? waiting
    : waitsOnTeammates(run) ? []
    : [{ kind: "note", text: run.attention || t("routineCalendar.runWaiting"), botId: run.botId, ...(threadId && onOpenThread ? { threadId } : {}) }];
}

/** What waits on the person (answerable in place), then what went wrong or is held back: the queue place, the
 * problems of a completed run, the error or the block in one plain line, the readiness checks, the teammates it was
 * handed to, and the pause a failure caused with its Resume. */
export function RunAttention({ run, runs, bots, detail, waitingItems, working = false, error, onStop, onResume, onOpenThread }: {
  run: RoutineRun;
  runs?: readonly RoutineRun[];
  bots: Bot[];
  detail: BotActivityDetail | null;
  waitingItems: readonly (WaitingItem | WaitingNote)[];
  working?: boolean;
  error?: string;
  onStop?: () => void;
  onResume?: () => void;
  onOpenThread?: (botId: string, threadId: string) => void;
}) {
  // 2026-11-01: completed, but not all of it went right.
  const problems = routineRunProblems(run);
  const queue = runs ? routineQueuePosition(run, runs) : null;
  const queuePlace = queue && queue.count > 1 ? t("routineRun.queuePosition", { position: queue.position, count: queue.count }) : "";
  const threadId = runThreadId(run, detail);
  // 2026-11-03: a blocked run says why in one plain line (its row's line);
  // any other error in plain words, never a lone "{".
  const blocked = run.status === "blocked";
  const readinessBlocker = run.readiness?.find(check => !check.ok);
  const errorText = blocked && readinessBlocker ? routineReadinessLine(readinessBlocker) : blocked ? routineRunBlockedLine(run) : run.error ? routineResultText(routineRunError(run.error)).text || routineRunError(run.error) : undefined;
  // #4204: an ask a pinned card holds is drawn there only
  const waitingShown = useWaitingNotPinned(waitingItems);
  return (
    <>
      {waitingShown.length > 0 && <div data-run-waiting><WaitingOnYou items={waitingShown} threadId={threadId ?? ""} botFor={(id) => bots.find((candidate) => candidate.id === id)} onCancel={() => onStop?.()} onOpenThread={onOpenThread} /></div>}
      {run.status === "queued" && (run.attention || queuePlace) && <div data-run-deferred className="rounded-xl border border-accent/30 bg-accent/10 px-3.5 py-2.5 text-[12.5px] text-accent-text"><span className="font-medium">{t("routineRun.deferred")}</span>{run.attention && <> · {run.attention}</>}{queuePlace && <> · <span data-run-queue-position>{queuePlace}</span></>}</div>}
      {problems && <div data-run-problems role="status" className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-warning"><CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 whitespace-pre-wrap"><span className="font-medium">{t("routines.status.completedWithProblems")}</span>{"\n"}{problems}</span></div>}
      {run.status !== "waiting" && errorText && <div data-run-error={blocked ? "blocked" : "failed"} role="alert" className={cn("flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] leading-relaxed", blocked ? "border-warning/30 bg-warning/10 text-warning" : "border-danger/30 bg-danger/10 text-danger")}><CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 whitespace-pre-wrap">{errorText}</span></div>}
      {run.readiness && !run.redacted && <RunFold id="readiness" label={t("routineReadiness.action")}><RoutineReadinessList checks={run.readiness} /></RunFold>}
      {run.handedTo && run.handedTo.length > 0 && !run.redacted && <TeammateThreadLinks handedTo={run.handedTo} onOpenThread={onOpenThread} />}
      {run.autoPaused && <div data-run-auto-paused className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-[12.5px] text-warning"><span className="font-medium">{routineAutoPausedText(run.autoPaused.failures)}</span>{onResume && <button type="button" data-routine-resume onClick={onResume} disabled={working} className="inline-flex items-center gap-1 rounded-md bg-warning/15 px-2 py-0.5 font-medium hover:bg-warning/25 disabled:opacity-50"><CirclePlay size={11} aria-hidden="true" />{t("routines.autoPause.resume")}</button>}</div>}
      {detail?.note && run.status !== "waiting" && !errorText && <p className="rounded-lg bg-warning/10 px-3 py-2 text-[12.5px] text-ink">{detail.note}</p>}
      {error && <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-[11.5px] text-danger">{error}</div>}
    </>
  );
}

/** The run's report as Markdown (tables included), or what stands for it (nothing to report, working, not started,
 * read only). Nothing for a failed, missed, cancelled or waiting run without a report: its state already says it.
 * The whole report when the run carries it (`report`, useWholeReport), else what its record keeps (`output`). */
export function RunResult({ run }: { run: RoutineRun }) {
  const quiet = run.status === "completed" && run.quiet;
  const text = run.report ?? run.output;
  const reported = Boolean(text?.trim()) && !run.redacted;
  const readable = reported ? routineResultText(text) : null;
  const showResult = reported || quiet || run.redacted || !["failed", "missed", "cancelled", "waiting"].includes(run.status);
  if (!showResult) return null;
  return (
    <section data-run-result aria-label={t("routineRun.result")} className="rounded-xl border border-hairline/40 bg-card px-4 py-3">
      {run.redacted ? <p className="text-[12.5px] text-ink-secondary">{t("routines.scope.redacted")}</p>
        : reported ? <div className="chat-markdown max-w-[72ch] text-[13.5px] leading-relaxed text-ink"><ChatMarkdown text={readable?.structured ? readable.text : text!} />{readable?.details && <RunResultDetails details={readable.details} />}</div>
        : quiet ? <p className="text-[12.5px] text-ink-secondary">{t("routineRun.quiet")}</p>
        : run.status === "running" || run.status === "queued" ? <p className="flex items-center gap-2 text-[12.5px] text-ink-secondary"><Loader2 size={13} className="animate-spin text-accent motion-reduce:animate-none" aria-hidden="true" />{t(run.status === "running" ? "routineRun.resultPending" : "routineRun.resultQueued")}</p>
        : <p className="text-[12.5px] text-ink-secondary">{t("routines.noOutput")}</p>}
    </section>
  );
}

/** The run's steps, grouped and folded, then the files it touched. */
export function RunSteps({ run, detail, detailError }: { run: RoutineRun; detail: BotActivityDetail | null; detailError: boolean }) {
  const steps = detail?.steps ?? [];
  return run.redacted ? <p className="text-[12.5px] text-ink-secondary">{t("routines.scope.redacted")}</p>
    : detail === null ? (detailError ? <p className="text-[12.5px] text-ink-secondary">{t("routineRun.stepsUnavailable")}</p> : <p className="flex items-center gap-2 text-[12.5px] text-ink-secondary"><Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("routineRun.stepsLoading")}</p>)
    : steps.length === 0 ? <p className="text-[12.5px] text-ink-secondary">{detail.threadId ? t("botPanel.activity.stepsEmpty") : t("routineRun.stepsUnavailable")}</p>
    : <>
        <StepBoundary stepId={run.id} fallbackText={stepFallbackText(steps[0])}>
          <ActivityStepGroups steps={steps} truncated={detail.stepsTruncated} threadId={detail.threadId} />
        </StepBoundary>
        {detail.files.length > 0 && <ul className="mt-3 flex flex-col gap-1" aria-label={t("botPanel.activity.files")}>{detail.files.map((file) => <li key={file} className="flex min-w-0 items-center gap-2 text-[12px] text-ink"><FileText size={13} aria-hidden="true" className="shrink-0 text-ink-secondary" /><ActivityFileButton threadId={detail.threadId} path={file} /></li>)}</ul>}
      </>;
}
