import type { EffortLevel } from "../../shared/model-selection.ts";
import type { RoutineSchedule, RoutineScheduleInput } from "./routine-scheduling.ts";
import type { RoutineRequirements } from "../../shared/routine-readiness.ts";
import type { RoutinePackageStamp, RoutineContextAttachment, RoutineTarget, RoutineRunOn } from "./routine-run-types.ts";
import type { RoutineOrigin, RoutineWithheld } from "./routine-origin.ts";
import type { RoutinePrecheck } from "./routine-precheck.ts";
import type { RoutineGoal, RoutineGoalInput } from "../../shared/routine-goal.ts";
import type { RoutineAwaySkips } from "./routine-away.ts";
import type { RoutineAccess, RoutineRunHandoff } from "../../shared/routines.ts";
import type { RoutineAutoPause } from "../../shared/routine-auto-pause.ts";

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
  /** Server-private, never on the wire: who created it, who else changed it, its definition as the creator left it, the request they last approved on a card, and the write out of the app since which its runs read no saved secret (server/routines/routine-origin.ts). */
  createdBy?: string; changedBy?: string; registered?: string; approved?: string; withheld?: RoutineWithheld; /** whose words its work is, when not the person's: its runs are so too */ madeFrom?: RoutineOrigin["madeFrom"];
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

export interface RoutineSuspension { reason: RoutineSuspendReason; at: number }

/** What admission answers for a run (slice 6). */
export type RoutineAdmission = { ok: true } | { ok: false; error: string; suspend?: RoutineSuspendReason; retryAfterMs?: number;
  /** What the run says when its retries are spent (default: the rate limit's words). */
  skipped?: string };

export interface RoutineHandedOutOutcome {
  root: { status: string; outcome?: string; detail: string; result: string };
  /** Teammates whose work did not complete, by name when known. */
  failed: Array<{ name: string; outcome: string; detail: string }>;
  /** 2026-11-03: every teammate the work went to, linked from the run. */
  handed?: RoutineRunHandoff[];
  pending: boolean;
}

export interface RoutineInput {
  requires?: RoutineRequirements | null;
  name: string;
  prompt: string;
  target?: RoutineTarget;
  botId: string;
  /** `null` deliberately clears a room when changing the target back to a bot. */
  groupId?: string | null;
  runOn?: RoutineRunOn;
  enabled?: boolean;
  schedule: RoutineScheduleInput;
  durationMinutes?: number;
  /** `null` deliberately removes an existing safety cap. */
  timeoutMinutes?: number | null;
  attachments?: RoutineContextAttachment[];
  phoneLine?: string;
  continuity?: boolean;
  sameConversation?: boolean;
  /** Webhook schedule only: optional payload field filter for the owned webhook. */
  payloadFilter?: Record<string, string> | null;
  overlap?: "skip" | "queue";
  /** Only while the person is there (server/routines/routine-away.ts). */
  onlyWhenPresent?: boolean;
  runOnStartup?: boolean;
  /** Post results in the conversation; null clears to the installation default. */
  postResults?: boolean | null;
  /** Tag after + on the bot's mail address. Null clears it. */
  mailAlias?: string | null;
  /** Omission preserves it; null removes it. */
  precheck?: RoutinePrecheck | null;
  /** Failed runs in a row that pause the routine (0 never). Omission
   * preserves it; null goes back to the default. */
  autoPauseAfter?: number | null;
  /** Omission preserves routing; null resets it to the bot's main thread. */
  resultsThreadId?: string | null;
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
  /** #2696: the goal (a sentence, or { text, deadline }); null removes it,
   * omission preserves it on updates. */
  goal?: RoutineGoalInput | RoutineGoal | string | null;
}

/** Where a routine turned on or off was changed from, for its line in that
 * conversation (server/routines/routine-chat-events.ts). */
export interface RoutineEnabledChange {
  enabled: boolean;
  threadId: string;
  /** the routine card the change was confirmed on, when there is one */
  messageId?: string;
}

/** Where a routine's definition was created, updated or deleted, for its
 * named line in that conversation (server/routines/routine-chat-events.ts). */
export interface RoutineChangeNote {
  action: "created" | "updated" | "deleted";
  threadId: string;
  /** the routine card the change was confirmed on, when there is one */
  messageId?: string;
}

/** #5025: what raiseClaimedCard knows of the run whose claim it draws. */
export interface RoutineClaimedCardContext {
  /** #4233: the cards hold nothing (a repeating routine's run). */
  noHold?: true;
  /** The conversations of this routine's earlier runs (the one before, and
   * any still waiting): an open card there that carries the same ask is
   * the card, never drawn twice. */
  earlierThreads?: readonly string[];
  /** The claim window's start (claimWindowStart): a card of the bot for the
   * person drawn since then, anywhere, is the card its words speak of. */
  since?: number;
}

/** #5025: raiseClaimedCard's answer when every ask of the claim
 * already has an open card of the bot for the person (same ask, same
 * ticket, or this trigger's earlier run): nothing new is drawn, and the
 * run ends normally with its words in its log. */
export const ROUTINE_CLAIM_ALREADY_OPEN: { readonly alreadyOpen: true } = Object.freeze({ alreadyOpen: true as const });
