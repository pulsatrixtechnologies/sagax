/** One job: the routine store's record shape (what routines.json keeps and
 * the wire carries), the store clone, and the input error of a routine the
 * caller described wrongly. Pure move out of server/routines/routines.ts
 * (#5799), no behaviour change. */
import type { EffortLevel } from "../../shared/model-selection.ts";
import type { RoutineRequirements } from "../../shared/routine-readiness.ts";
import type { RoutineAutoPause } from "../../shared/routine-auto-pause.ts";
import type { RoutineGoal } from "../../shared/routine-goal.ts";
import type { RoutineAccess } from "../../shared/routines.ts";
import { cleanGithubEventSchedule } from "../../shared/routine-github.ts";
import { cleanProductEventSchedule } from "../../shared/routine-product-event.ts";
import { storedTiming } from "../../shared/routine-timing.ts";
import { type RoutineSchedule } from "./routine-scheduling.ts";
import type { RoutineContextAttachment, RoutinePackageStamp, RoutineTarget, RoutineRunOn } from "./routine-run-types.ts";
import type { RoutineAwaySkips } from "./routine-away.ts";
import type { RoutinePrecheck } from "./routine-precheck.ts";
import { cloneAttachments } from "./routine-start.ts";

export interface Routine {
  requires?: RoutineRequirements;
  id: string;
  name: string;
  prompt: string;
  target: RoutineTarget;
  /** A bot routine's owner, or the lead coordinator for a room goal. */
  botId: string;
  groupId?: string;
  runOn: RoutineRunOn;
  enabled: boolean;
  schedule: RoutineSchedule;
  /** Legacy calendar/display length. Kept for persisted-data compatibility. */
  durationMinutes: number;
  /** Optional safety cap for active work. Missing means no timeout. */
  timeoutMinutes?: number;
  attachments?: RoutineContextAttachment[];
  /** Personal text for a successful run's phone alert. */
  phoneLine?: string;
  /** Carry the previous run's report into the next run's prompt, so recurring
   * work builds on itself instead of restarting cold. Optional so existing
   * files migrate in place. */
  continuity?: boolean;
  /** Each run continues this routine's previous run conversation instead of
   * starting a new one. In Sagax the report still lands in the bot's one chat;
   * the option reuses the previous run's hidden task thread. */
  sameConversation?: boolean;
  /** Webhook schedule only: optional payload field filter copied onto the
   * owned webhook at create. Edits after that go to the webhook itself. */
  payloadFilter?: Record<string, string>;
  /** Default skips overlapping scheduled occurrences. Queue retains at most
   * one pending scheduled run; manual/webhook requests stay independent. */
  overlap?: "skip" | "queue";
  /** Also run once each time Sagax starts, for a computer that is often
   * off at the scheduled time. Absent means off, so older files load as-is. */
  runOnStartup?: boolean;
  skippedRuns?: number;
  lastSkippedAt?: number;
  /** Derived from retained terminal receipts, not another persisted authority. */
  failureStreak?: number;
  /** 2026-10-26 (shared/routine-auto-pause.ts): failed runs in a row that
   * pause this routine. Absent: the default (5); 0 never pauses. */
  autoPauseAfter?: number;
  /** Set when the routine paused itself after that many failures; cleared
   * when it is turned back on. */
  autoPaused?: RoutineAutoPause;
  /** Failures that finished before this no longer count toward the streak:
   * turning the routine back on starts the count again from zero. */
  failuresClearedAt?: number;
  /** Runs that finished in the last seven days, and how many of them completed. */
  weekRuns?: { ok: number; total: number };
  /** Conversation that created this routine in chat. Calendar/import-created
   * routines intentionally have no source, and older files migrate in place. */
  sourceThreadId?: string;
  /** The thread chosen in "Post results to", or a Cloud guest's own
   * results thread; execution still gets a fresh task. Absent: every run
   * reports into the bot's main thread as it is when the run is made. */
  resultsThreadId?: string;
  /** Server-private: added from the organization's library. Never on the
   * wire (routineWithHealth drops it); packageStamps() reads it. */
  installedPackage?: RoutinePackageStamp;
  /** Slice 6: the principal this routine runs as (who wrote its work).
   * Absent: the target bot's owner (the coordinator for a room goal). */
  runAs?: string;
  /** Slice 6: why the routine creates no runs until its person acts. */
  suspended?: RoutineSuspension;
  /** 2026-10-16: runs only while its person is there (server/routines/routine-away.ts).
   * Absent: runs whether they are there or not. */
  onlyWhenPresent?: boolean;
  /** 2026-10-22 post this routine's completed results in the person's
   * conversation (a visible report, never the prompt). Absent inherits the
   * installation default (features.routinesInConversation). Approvals,
   * questions and errors surface whichever this is; a quiet run stays silent. */
  postResults?: boolean;
  /** Tag after + on the bot's mail address. Inbound mail with that tag is
   * marked for this routine. Sends still leave from the connector. */
  mailAlias?: string;
  /** Occurrences skipped while the person was away, until dismissed. */
  awaySkips?: RoutineAwaySkips;
  /** Deterministic test run before a scheduled run starts any model turn
   * (server/routines/routine-precheck.ts). Absent: every due run starts a turn. */
  precheck?: RoutinePrecheck;
  /** 2026-10-28 (shared/routine-folders.ts): the folder of its bot it sits
   * in, as the person named it. Absent: no folder. Never part of what runs. */
  folder?: string;
  /** #4098 (shared/outcomes.ts): the stored outcome of its bot it serves.
   * Absent: it is an outcome of its own. Never part of what runs. */
  outcome?: string;
  /** Delete once the schedule ends and the last run settles (#1648). */
  deleteWhenFinished?: boolean;
  /** 2026-11-04 (shared/routine-model.ts): the model its runs use, on the
   * bot's own engine. Absent: the bot's model. A model the bot's engine
   * does not offer is ignored at run start. */
  model?: string;
  /** #2038: Claude sub-agent model for its runs (CLAUDE_CODE_SUBAGENT_MODEL).
   * Overrides the bot's fast model and the routine model for sub-agents only.
   * Absent: resolveClaudeSubagentModel (fast, else routine model, else none). */
  subagentModel?: string;
  /** 2026-11-05 (shared/routine-act-as.ts): the Perspicax role its runs act
   * as ("Au nom de"); "" is "Moi". Absent: not chosen yet. */
  actAs?: string;
  /** Reasoning effort for runs only; absent follows the bot. */
  effort?: EffortLevel;
  /** #2696 (shared/routine-goal.ts): the objective the runs pursue; the bot
   * picks when to check next and the routine stops once it is reached. */
  goal?: RoutineGoal;
  /** Confined runs: read Gmail/Calendar and write reply drafts only. */
  access?: RoutineAccess;
  nextRunAt: number | null;
  /** Scheduled slot a flexible routine advances from. Absent for exact timing. */
  nominalRunAt?: number;
  /** Nominal slot this routine already consumed. Later placement never chooses it or an earlier slot. */
  lastFiredNominalAt?: number;
  createdAt: number;
  updatedAt: number;
}

/** Slice 6 (D9): why an organization routine is paused by the server. */
export type RoutineSuspendReason = "person_out" | "no_right";
export const ROUTINE_SUSPEND_REASONS: readonly RoutineSuspendReason[] = ["person_out", "no_right"];
export interface RoutineSuspension { reason: RoutineSuspendReason; at: number }

export function cloneSchedule(schedule: RoutineSchedule): RoutineSchedule {
  if (schedule.type === "webhook") return { type: "webhook" };
  if (schedule.type === "event") {
    if (schedule.source === "perspicax") return cleanProductEventSchedule(schedule);
    return schedule.source === "github" ? cleanGithubEventSchedule(schedule) : { type: "event", source: "email" };
  }
  if (schedule.type === "once") return { type: "once", at: schedule.at };
  if (schedule.type === "limit_reset") return { type: "limit_reset", engine: schedule.engine, repeat: schedule.repeat, at: schedule.at };
  if (schedule.type === "cron") return { ...schedule };
  if (schedule.type === "interval") {
    return {
      type: "interval",
      everyMinutes: schedule.everyMinutes,
      anchorAt: schedule.anchorAt,
      ...(schedule.weekdays ? { weekdays: [...schedule.weekdays] } : {}),
      ...(schedule.window ? { window: { ...schedule.window } } : {}),
      ...(schedule.endsAt === undefined ? {} : { endsAt: schedule.endsAt }),
      ...storedTiming(schedule),
    };
  }
  return { type: "daily", time: schedule.time, weekdays: [...schedule.weekdays], ...storedTiming(schedule) };
}

/** The clone the store's rollback and the wire make of a routine: its stored
 * copy with its nested records copied. */
export function cloneRoutine(routine: Routine): Routine {
  return {
    ...routine,
    schedule: cloneSchedule(routine.schedule),
    ...(routine.requires ? { requires: structuredClone(routine.requires) } : {}),
    attachments: cloneAttachments(routine.attachments),
    ...(routine.suspended ? { suspended: { ...routine.suspended } } : {}),
    ...(routine.awaySkips ? { awaySkips: { ...routine.awaySkips } } : {}),
    ...(routine.precheck ? { precheck: { ...routine.precheck } } : {}),
    ...(routine.autoPaused ? { autoPaused: { ...routine.autoPaused } } : {}),
  };
}
