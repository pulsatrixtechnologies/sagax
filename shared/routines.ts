import type { EffortLevel } from "./model-selection.ts";
import type { ComputerOrderSkip } from "./computer-order.ts";
import type { RoutineGoal } from "./routine-goal.ts";
import type { RoutineRequirements, RoutineReadinessCheck } from "./routine-readiness.ts";
/** Routine wire shapes — the routine and run records as they ride the REST
 * snapshot and the `routine` / `routine.run` live frames. Moved verbatim
 * from the client's hand-maintained mirrors (src/lib/routines.ts) so the
 * frame union and every client consumer share one home; the client file
 * re-exports these under the same names. */
import type { LimitResetSchedule, LimitResetScheduleInput } from "./limit-reset.ts";
import type { RoutineWatchPrecheck } from "./routine-watch.ts";
import type { RoutineCronSchedule } from "./routine-schedule.ts";
import type { RoutineWindowTiming } from "./routine-timing.ts";
import type { RoutineAutoPause } from "./routine-auto-pause.ts";
import type { RoutineGithubEventSchedule } from "./routine-github.ts";
import type { RoutineProductEventSchedule } from "./routine-product-event.ts";

/** The attention line also identifies delegated waits saved before waitingOn was recorded. */
export const ROUTINE_WAITING_ON_TEAMMATES = "Waiting for delegated work to finish";

export function waitsOnTeammates(run: Pick<RoutineRun, "waitingOn" | "attention">): boolean {
  return run.waitingOn === "teammates" || run.attention === ROUTINE_WAITING_ON_TEAMMATES;
}

export interface RoutineIntervalWindow {
  start: string;
  end: string;
}

export type RoutineSchedule =
  | (RoutineCronSchedule & RoutineWindowTiming)
  | { type: "once"; at: number }
  | ({ type: "daily"; time: string; weekdays: number[] } & RoutineWindowTiming)
  | ({
    type: "interval";
    everyMinutes: number;
    anchorAt: number;
    /** Local weekdays (Sunday = 0). Missing means every day. */
    weekdays?: number[];
    /** Local wall-clock window. Missing means all day. */
    window?: RoutineIntervalWindow;
    /** Inclusive epoch-millisecond cutoff. Missing means never. */
    endsAt?: number;
  } & RoutineWindowTiming)
  /** Runs when an engine's usage limit resets (shared/limit-reset.ts). */
  | LimitResetSchedule
  | { type: "webhook" }
  | { type: "event"; source: "email" }
  /** Runs on GitHub events (issue opened or labeled, PR opened, review
   * requested...), through the routine's own typed GitHub trigger. */
  | RoutineGithubEventSchedule
  /** #4250: runs when a watched resource changes in a product, through the
   * routine's own typed Perspicax trigger. */
  | RoutineProductEventSchedule;

/** A routine that starts from a delivery, never from the clock. */
export type RoutineTriggerSchedule = Extract<RoutineSchedule, { type: "webhook" | "event" }>;

/** True for a webhook, email, GitHub or product change trigger. Both shapes have no time, so every
 * clock path (the tick, a resume, a label) must handle them before it reads
 * `.time`. */
export function isTriggerSchedule(
  schedule: { type: string; source?: unknown } | null | undefined,
): schedule is RoutineTriggerSchedule {
  if (!schedule) return false;
  if (schedule.type === "webhook") return true;
  return schedule.type === "event" && (schedule.source === "email" || schedule.source === "github" || schedule.source === "perspicax");
}

export type RoutineScheduleInput =
  | Extract<RoutineSchedule, { type: "once" | "daily" | "cron" | "webhook" | "event" }>
  | LimitResetScheduleInput
  | ({
    type: "interval";
    everyMinutes: number;
    anchorAt: number;
    /** `null` explicitly restores the every-day default on updates. */
    weekdays?: number[] | null;
    /** `null` explicitly restores the all-day default on updates. */
    window?: RoutineIntervalWindow | null;
    /** `null` explicitly removes an existing end date on updates. */
    endsAt?: number | null;
  } & RoutineWindowTiming);

export type RoutineRunOn = "maus" | "cloud";

/** What a routine's runs may do. `read-and-draft`: read Gmail and Google Calendar and write reply drafts; every other
 * tool is refused outright, never turned into a card. Missing means the bot's own level. */
export type RoutineAccess = "read-and-draft";

export type RoutineTarget = "bot" | "room-goal";
export type RoutineGoalStatus =
  | "completed"
  | "needs-input"
  | "blocked"
  | "limit-reached"
  | "paused"
  | "stopped"
  | "failed";

export interface RoutineContextAttachment {
  id: string;
  kind: "file" | "image";
  name: string;
  path: string;
  size: number;
}

export type RoutineRunTrigger = "schedule" | "manual" | "webhook" | "proactive" | "startup";

export type RoutineRunStatus =
  | "queued"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  /** Flow refused run init (previous unclosed / unknown routine / run_exists). */
  | "blocked"
  | "cancelled"
  | "missed"
  /** The routine's pre-check found nothing to do; no turn started. */
  | "nothing_to_report";

/** Why a run started a second time by itself: its engine stalled, Sagax
 * restarted while it ran, the provider rate-limited it or failed for a moment,
 * it waited for its engine's usage limit to reset, or the model returned only
 * reasoning / an empty reply. A run gets one. */
export type RoutineRetryCause = "stalled" | "restarted" | "rate_limited" | "provider" | "usage_limit" | "empty_response";

/** The statuses both failure indicators count: a run that went wrong and has
 * not been acknowledged. One home so the sidebar dot, the errors pill, the
 * logs filter and the bulk-seen sweep cannot drift apart. */
export const ROUTINE_PROBLEM_STATUSES: readonly RoutineRunStatus[] = ["failed", "blocked", "missed"];

/** When a run counts as having happened, for ordering: the app's trend, its logs and the server's bounded read all
 * sort by this, so the three agree on which runs are the newest. */
export function routineRunTime(run: Pick<RoutineRun, "createdAt" | "startedAt" | "scheduledFor">): number {
  return run.createdAt || run.startedAt || run.scheduledFor;
}

export function isRoutineProblemRun(run: { status: RoutineRunStatus; problems?: string }): boolean {
  // 2026-11-01: a run that completed with problems counts as a problem too.
  return ROUTINE_PROBLEM_STATUSES.includes(run.status) || (run.status === "completed" && Boolean(run.problems));
}

/** A run the news helper reads: which routine it belongs to, how it ended and
 * when it happened, and whether the person acknowledged it. */
export type RoutineRunNewsInput = Pick<RoutineRun, "id" | "routineId" | "status" | "problems" | "seenAt" | "createdAt" | "startedAt" | "scheduledFor">;

/** [M-20261216-008] The unseen problem runs that are news: a routine's first
 * unacknowledged failure is news until the person acknowledges it (a run's
 * `seenAt`, from the Inbox notice's close or the logs' own marking), and a
 * failure after an acknowledged one with no completed run between is the same
 * problem, not news. Returns the unseen problem runs of every routine with
 * news, in run order; the routines behind them are what the notice counts. */
export function routineNewsRuns<T extends RoutineRunNewsInput>(runs: readonly T[]): T[] {
  const byRoutine = new Map<string, T[]>();
  for (const run of runs) {
    const group = byRoutine.get(run.routineId);
    if (group) group.push(run); else byRoutine.set(run.routineId, [run]);
  }
  const news: T[] = [];
  for (const group of byRoutine.values()) {
    group.sort((left, right) => routineRunTime(left) - routineRunTime(right));
    let acknowledged = false;
    let isNew = false;
    for (const run of group) {
      if (isRoutineProblemRun(run)) {
        if (run.seenAt) acknowledged = true;
        else if (!acknowledged) isNew = true;
      } else if (run.status === "completed") acknowledged = false;
    }
    if (isNew) for (const run of group) if (isRoutineProblemRun(run) && !run.seenAt) news.push(run);
  }
  return news;
}

/** The logs view's status filter: every run, the composite problem set the
 * indicators count, or one exact status. */
export type RoutineRunStatusFilter = "all" | "problems" | RoutineRunStatus;

/** Whether a run shows under a logs status filter. A completed run that had
 * nothing for the person (`quiet`, 2026-10-22) is listed as Nothing to
 * report, with the pre-check's quiet runs. */
export function routineRunMatchesStatus(run: { status: RoutineRunStatus; quiet?: true; problems?: string }, filter: RoutineRunStatusFilter): boolean {
  if (filter === "all") return true;
  if (filter === "problems") return isRoutineProblemRun(run);
  const status = run.status === "completed" && run.quiet ? "nothing_to_report" : run.status;
  return status === filter;
}

export interface Routine {
  requires?: RoutineRequirements;
  id: string;
  name: string;
  prompt: string;
  target: RoutineTarget;
  botId: string;
  groupId?: string;
  runOn: RoutineRunOn;
  enabled: boolean;
  schedule: RoutineSchedule;
  durationMinutes: number;
  /** Optional wall-clock safety limit. Missing means the run is unlimited. */
  timeoutMinutes?: number;
  overlap?: "skip" | "queue";
  phoneLine?: string;
  /** Each run starts with the previous run's report. */
  continuity?: boolean;
  /** Each run continues this routine's previous run conversation instead of
   * starting a new one. Reports still land in the bot's one chat. */
  sameConversation?: boolean;
  /** Webhook schedule only: optional payload field filter. */
  payloadFilter?: Record<string, string>;
  /** Also run once each time Sagax starts. */
  runOnStartup?: boolean;
  skippedRuns?: number;
  lastSkippedAt?: number;
  failureStreak?: number;
  /** 2026-10-26 (shared/routine-auto-pause.ts): failed runs in a row that
   * pause this routine. Absent: the default (5); 0 never pauses. */
  autoPauseAfter?: number;
  /** The routine paused itself after this many failures in a row. */
  autoPaused?: RoutineAutoPause;
  /** Failures before this no longer count (turned back on). */
  failuresClearedAt?: number;
  /** Runs that finished in the last seven days, and how many of them completed. */
  weekRuns?: { ok: number; total: number };
  attachments?: RoutineContextAttachment[];
  sourceThreadId?: string;
  resultsThreadId?: string;
  /** Slice 6 (organization server): the person this routine runs as. */
  runAs?: { principalId: string; name: string };
  /** #7933 review: where this routine will run, resolved on the server for
   * whoever reads it (the bot's own order before the person's, cloud-only
   * bots and all). No device name: `place` only. Absent when the server
   * could not read a place; pages then resolve it themselves or stay short. */
  runPlace?: { token: string; place: "this_computer" | "cloud" | "vm" | "off"; name: null; used: boolean; reason: ComputerOrderSkip | null };
  /** Slice 6: paused because its person is out or lost the right to run
   * the bot (never for lack of a delegation since 2026-10-08). */
  suspended?: { reason: RoutineSuspendReason; at: number };
  /** 2026-10-16: runs only while its person is there (server/routines/routine-away.ts). */
  onlyWhenPresent?: boolean;
  /** 2026-10-22 whether this routine's completed runs post their
   * result message in the person's conversation. `true` posts (as a visible
   * report, never the prompt); `false`/absent is silent and the result lives
   * only in Automations. Approvals, questions and errors always surface, and
   * a NOTHING_TO_REPORT run stays silent, whichever this is. Absent on a new
   * routine inherits the installation default (features.routinesInConversation);
   * existing routines were migrated to true so nothing went silent. */
  postResults?: boolean;
  /** Tag after + on the bot's mail address. Inbound mail with that tag is
   * marked for this routine. Sends still leave from the connector. */
  mailAlias?: string;
  /** Occurrences skipped while the person was away; `reportedAt` once they
   * are back. Cleared by POST /api/routines/:id/away-seen. */
  awaySkips?: { count: number; firstAt: number; lastAt: number; reportedAt?: number };
  /** A pre-check run before each scheduled turn (server/routines/routine-precheck.ts):
   * a condition on its own receipts, or (2026-10-26) a watch that starts the
   * run only when something changes (shared/routine-watch.ts). */
  precheck?: RoutineWatchPrecheck | { kind: "condition"; test: string; [field: string]: unknown } | { kind: "code"; check: string };
  /** 2026-10-28 (shared/routine-folders.ts): the folder of its bot it sits
   * in. Absent: no folder. */
  folder?: string;
  /** #4098 (shared/outcomes.ts): the stored outcome of its bot it serves.
   * Absent: it is an outcome of its own. */
  outcome?: string;
  /** Delete this routine once its schedule has no more runs and the last
   * run has settled (completed, failed, cancelled or missed). Only for a
   * schedule with a known end (once, or interval with endsAt). Off by
   * default. Past runs stay in the calendar and the run log. */
  deleteWhenFinished?: boolean;
  /** Confined runs: read Gmail/Calendar and write reply drafts only. */
  access?: RoutineAccess;
  /** 2026-11-04 (shared/routine-model.ts): the model its runs use, on the
   * bot's own engine. Absent: the bot's model. */
  model?: string;
  /** #2038: Claude sub-agent model for its runs. Absent: fast model / none. */
  subagentModel?: string;
  /** 2026-11-05 (shared/routine-act-as.ts): the Perspicax role its runs act
   * as ("Au nom de"); "" is "Moi". Absent: not chosen yet. */
  actAs?: string;
  /** Reasoning effort for runs only; absent follows the bot. */
  effort?: EffortLevel;
  /** #2696: the goal its runs pursue, with its progress. */
  goal?: RoutineGoal;
  /** #4098: what of this routine waits on the person now, as the server
   * reads it from the facts the chat's row gate reads (server/routines/
   * routine-needs-person.ts): null when nothing does, or for someone else's
   * routine seen through a wider scope. Absent on an older server. */
  needsPerson?: RoutineNeedsPerson | null;
  nextRunAt: number | null;
  /** Scheduled slot a flexible routine advances from. Absent for exact timing. */
  nominalRunAt?: number;
  /** Nominal slot already consumed. Later placement never chooses it or an earlier slot. */
  lastFiredNominalAt?: number;
  createdAt: number;
  updatedAt: number;
  /** 2026-10-09 (GET /api/routines, server/routines/routine-scope.ts): its bot's
   * owner, the teams it belongs to (the owner's and run-as person's teams
   * and the teams its bot is shared with), its bot, and whether this viewer
   * may run it now or edit it. Absent on a live frame or an older server. */
  owner?: { id: string; name: string; avatarUrl?: string };
  teamIds?: string[];
  bot?: { id: string; name: string };
  canRun?: boolean;
  canEdit?: boolean;
  /** Someone else's routine seen through a wider scope: its instructions,
   * attachments and threads are withheld. */
  redacted?: true;
}

/** #4098: what of a routine waits on the person, once, with the run it
 * comes from: a question or approval card still open, items only they can
 * do not yet settled, a problem the chat told them and no good run since,
 * a pause after failures, a goal past its deadline or stalled. `text` is
 * the bot's own sentence (empty: the app says it in its own words). */
export interface RoutineNeedsPerson {
  kind: "question" | "items" | "problem" | "paused" | "goal";
  text: string;
  runId?: string;
  since: number;
  /** `paused`: the failures in a row that paused the routine. */
  failures?: number;
  /** `goal`: why the goal needs the person. */
  goal?: "expired" | "stalled";
  /** `goal` stalled: the checks in a row with the same progress. */
  checks?: number;
}

/** Slice 6: why an organization routine is paused by the server. A routine
 * always acts in its owner's name (2026-10-08): the old delegation reasons
 * are gone and a routine paused for one resumes when the server starts. */
export type RoutineSuspendReason = "person_out" | "no_right";

/** One teammate a run handed work to, and the thread that work runs in. */
export interface RoutineRunHandoff {
  botId: string;
  threadId: string;
  /** The teammate's name when known. */
  name?: string;
  /** Where that work stands: queued, running, completed, failed... */
  status: string;
  /** 2026-11-06: the work as one short title (the brief's first line). */
  task?: string;
  startedAt?: number;
  finishedAt?: number;
  /** How it ended, one short line (its outcome detail or result). */
  note?: string;
}

export interface RoutineRun {
  readiness?: RoutineReadinessCheck[];
  requires?: RoutineRequirements;
  id: string;
  routineId: string;
  routineName: string;
  prompt?: string;
  durationMinutes?: number;
  timeoutMinutes?: number;
  attachments?: RoutineContextAttachment[];
  target: RoutineTarget;
  goalStatus?: RoutineGoalStatus;
  botId: string;
  groupId?: string;
  runOn: RoutineRunOn;
  scheduledFor: number;
  /** Occurrences passed over at this wake, excluding runs the routine already saw and the one caught up. */
  missedCount?: number;
  status: RoutineRunStatus;
  manual: boolean;
  triggerSource?: RoutineRunTrigger;
  webhookId?: string;
  deliveryId?: string;
  /** Room task created for a team-goal run. */
  executionThreadId?: string;
  sourceThreadId?: string;
  resultsThreadId?: string;
  threadId?: string;
  startedAt?: number;
  finishedAt?: number;
  output?: string;
  /** #3581: the whole report, on the single-run read only (GET
   * /api/routines?run=): `output` keeps the record's 2,000 characters. */
  report?: string;
  /** 2026-10-22: a completed run that had nothing for the person; nothing
   * was posted to their conversation (server/routines/routine-report.ts). */
  quiet?: true;
  /** #4234: the form (show_widget) this run drew for the person, moved into
   * the conversation it reports to: that row waits on the person until it
   * is answered (Today, the pinned row, the connector's list). */
  form?: { threadId: string; widgetId: string };
  /** 2026-11-01: completed, but not all of it went right: why ("Completed
   * with problems"). Counts as a problem run. */
  problems?: string;
  /** Nonfatal notes recorded alongside the report of a completed run. */
  completionNotes?: string;
  /** #3479: this run ended with the same problem as the routine's previous
   * run (the bot's SAME_PROBLEM line, or the same recorded problems): the
   * row of the first run with it is updated in place, nothing new is posted
   * or rung. `count` is how many runs in a row had it, this one included,
   * since `since` (when the first of them finished). `anyProblem` (#3695,
   * #3910): a routine that repeats within a day counts its runs with
   * problems, whatever they said. */
  problemRepeat?: { firstRunId: string; since: number; count: number; anyProblem?: true };
  /** #3479: the first run without problems after `afterRuns` runs with
   * problems, the first of them finished at `since`: said once.
   * `firstRunId` (#4050): that streak's first run, its identity (a run
   * settled before it carries none). */
  recovered?: { afterRuns: number; since: number; firstRunId?: string };
  /** 2026-11-03: the teammates this run handed work to ("Sent work to a
   * teammate"), so the run and its card link the thread where that work's
   * outcome is. */
  handedTo?: RoutineRunHandoff[];
  /** 2026-11-01: a person started this run; its card shows from the start. */
  startedBy?: "person";
  /** 2026-11-01: a waiting run waits on its teammates' work, not on the person. */
  waitingOn?: "teammates";
  /** It waits with a card of its conversation after its turn was gone, instead of ending as lost. */
  cardHeld?: true;
  error?: string;
  /** Set when the run used its one automatic second start, and why. */
  retried?: RoutineRetryCause;
  /** 2026-11-02: how many times a limit sent this run on at once to another
   * model: another engine's, or its conversation's own after only Sagax's
   * quick model was refused (server/routines/routine-recovery.ts takeOver);
   * it never waited for a reset. */
  limitTakeovers?: number;
  /** A queued run starts no earlier than this. */
  retryAt?: number;
  /** Concise, redacted question or approval reason while status is waiting,
   * or why a queued run starts later. */
  attention?: string;
  cost?: number | null;
  denials?: string[];
  createdAt: number;
  /** 2026-10-26: this failure paused its routine after this many failures in a row. */
  autoPaused?: { failures: number };
  seenAt?: number;
  /** Earliest admission (ms) for a spread scheduled start or an admission retry. */
  admitAfter?: number;
  /** Slice 6: how many times admission was retried after a rate limit. */
  admitAttempts?: number;
  /** Someone else's run seen through a wider scope: output, instructions
   * and threads withheld (server/routines/routine-scope.ts). */
  redacted?: true;
  /** Snapshot of the routine's confined access for this run. */
  access?: RoutineAccess;
  /** Snapshot of the routine's model for this run. */
  model?: string;
  /** #2038: snapshot of the routine's Claude sub-agent model for this run. */
  subagentModel?: string;
  /** Snapshot of the routine's "Au nom de" role for this run ("" = Moi). */
  actAs?: string;
  /** Reasoning effort for runs only; absent follows the bot. */
  effort?: EffortLevel;
  /** Items its routine's checks handed this run, so they are kept or released once it ends. */
  checkKey?: string;
}

export interface RoutineInput {
  requires?: RoutineRequirements | null;
  name: string;
  prompt: string;
  target?: RoutineTarget;
  botId: string;
  groupId?: string | null;
  runOn?: RoutineRunOn;
  enabled?: boolean;
  schedule: RoutineScheduleInput;
  durationMinutes?: number;
  /** `null` explicitly removes the limit; omission preserves it on updates. */
  timeoutMinutes?: number | null;
  overlap?: "skip" | "queue";
  phoneLine?: string;
  /** Each run starts with the previous run's report. */
  continuity?: boolean;
  /** Each run continues this routine's previous run conversation. */
  sameConversation?: boolean;
  /** Webhook schedule only: optional payload field filter; null clears it. */
  payloadFilter?: Record<string, string> | null;
  /** 2026-10-16: runs only while its person is there (server/routines/routine-away.ts). */
  onlyWhenPresent?: boolean;
  runOnStartup?: boolean;
  /** 2026-10-22: post this routine's results in the conversation. `null`
   * clears it back to the installation default; omission preserves it. */
  postResults?: boolean | null;
  /** Tag after + on the bot's mail address. Null clears it. */
  mailAlias?: string | null;
  /** 2026-10-26: failed runs in a row that pause the routine (0 never);
   * `null` goes back to the default, omission preserves it. */
  autoPauseAfter?: number | null;
  attachments?: RoutineContextAttachment[];
  /** Omission preserves routing; null resets it to the bot's main thread. */
  resultsThreadId?: string | null;
  /** Omission preserves it; null removes it (every due time starts a turn). */
  precheck?: Routine["precheck"] | null;
  /** 2026-10-28: the bot's folder to put it in; null takes it out of its
   * folder, omission preserves it. */
  folder?: string | null;
  /** #4098: the bot's outcome to put it in; null takes it out (it is its
   * own again), omission preserves it. */
  outcome?: string | null;
  /** Delete once the schedule ends and the last run settles. Off unless true. */
  deleteWhenFinished?: boolean;
  /** `null` clears confined access; omission preserves it on updates. */
  access?: RoutineAccess | null;
  /** The model its runs use; null or "" goes back to the bot's model,
   * omission preserves it on updates. */
  model?: string | null;
  /** #2038: Claude sub-agent model; null or "" clears; omission preserves. */
  subagentModel?: string | null;
  /** The role its runs act as on Perspicax ("" = Moi); null clears the
   * choice, omission preserves it on updates. */
  actAs?: string | null;
  /** null resets to the bot; omission preserves it on updates. */
  effort?: EffortLevel | null;
  /** #2696: a goal (text or { text, deadline }); null removes it, omission preserves it. */
  goal?: string | { text: string; deadline?: number | string | null } | null;
}

/** True when the schedule has a known last occurrence: a one-time run, or
 * an interval or cron with a cutoff. Daily, webhook and email triggers
 * do not. */
export function scheduleHasKnownEnd(schedule: { type: string; endDate?: string; endsAt?: number | null; repeat?: unknown } | null | undefined): boolean {
  if (!schedule) return false;
  if (schedule.type === "once") return true;
  if (schedule.type === "limit_reset") return schedule.repeat !== "every_reset";
  if (schedule.type === "cron") return Boolean(schedule.endDate);
  return schedule.type === "interval" && typeof schedule.endsAt === "number";
}
