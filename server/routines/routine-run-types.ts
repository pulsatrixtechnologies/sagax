import type { ConfinedBy } from "../../shared/confined-by.ts";
import type { WorkSource } from "../../shared/line-provenance.ts";
import type { PartPair, RoutinePart } from "../packages/package-parts.ts";
import type { SignalLevel } from "../../shared/signal-levels.ts";
import type { EffortLevel } from "../../shared/model-selection.ts";
import type { RoutineRequirements, RoutineReadinessCheck } from "../../shared/routine-readiness.ts";
import type { GroupGoalRunStatus } from "../../shared/group-goal-run.ts";
import type { ProactiveMode } from "../../shared/proactive-mode.ts";
import type { RoutineAccess, RoutineRetryCause, RoutineRunHandoff } from "../../shared/routines.ts";
import type { RoutineUsageLimit } from "./routine-limit-words.ts";
/** `cloud` runs the agent itself inside the bot's Boat VM. `maus` keeps
 * using the provider selected on the MAUS and only borrows its configured
 * computer tools, if any. */
export type RoutineRunOn = "maus" | "cloud";

export type RoutineTarget = "bot" | "room-goal";

export type RoutineGoalStatus = Exclude<GroupGoalRunStatus, "working">;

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
  /** The pre-check found nothing to do: no turn, no message, no notice. */
  | "nothing_to_report";

export interface RoutineRun {
  readiness?: RoutineReadinessCheck[];
  requires?: RoutineRequirements;
  id: string;
  routineId: string;
  routineName: string;
  phoneLine?: string;
  /** Started again by the server in place of a run that was confined (index-leaves/botmailConfined.ts setOff), or woken by a text
   * or a call that shows its owner's number and proves nothing: confined whatever its trigger or its owner allow. */
  confined?: ConfinedBy;
  /** Its routine was made or rewritten from what came in from outside: its words are not the person's (messages/work-source.ts). */
  provenance?: Extract<WorkSource, "unproven">;
  /** The part of what it is told that is the person's own: the instructions, without what the event that started it says,
   * what its watch saw or what an earlier run wrote (Message.own). Said for every run an event starts; one that
   * does not say it (an older one) has none. */
  own?: string;
  /** Failed run whose investigation requested this verification. */
  verifiesRunId?: string;
  verifiedByRunId?: string;
  /** Snapshot the work so an edited/deleted definition cannot rewrite history. */
  prompt?: string;
  /** Snapshot of the legacy calendar/display length. */
  durationMinutes?: number;
  /** 2026-11-04: snapshot of the routine's model (shared/routine-model.ts).
   * Absent: the turn runs on the bot's model. */
  model?: string;
  /** #2038: snapshot of the routine's Claude sub-agent model override. */
  subagentModel?: string;
  /** 2026-11-05: snapshot of the routine's "Au nom de" role
   * (shared/routine-act-as.ts); "" is "Moi". Absent: not chosen. */
  actAs?: string;
  /** Reasoning effort for runs only; absent follows the bot. */
  effort?: EffortLevel;
  /** Snapshot of the optional active-work safety cap. */
  timeoutMinutes?: number;
  attachments?: RoutineContextAttachment[];
  target: RoutineTarget;
  /** Slice 6: the routine's runAs when this run was created. */
  runAs?: string;
  /** Exact terminal room outcome. `status` remains the scheduler lifecycle
   * while this preserves blocked/needs-input/limit semantics and closes the
   * cross-file crash-recovery gap with the room's goal card. */
  goalStatus?: RoutineGoalStatus;
  /** Snapshot the room as well as the coordinator so edited definitions do
   * not redirect already-queued team work. */
  groupId?: string;
  botId: string;
  runOn: RoutineRunOn;
  scheduledFor: number;
  /** Occurrences passed over at this wake, excluding runs the routine already saw and the one caught up. */
  missedCount?: number;
  /** #5127: the nominal slot a flexible scheduled run belongs to. The late
   * window is measured from this, not from the hashed start. */
  slotAt?: number;
  /** #5074: a manual run of a one-time routine stood for its scheduled
   * occurrence, so delete-when-finished may drop the routine when it settles. */
  consumedSchedule?: true;
  status: RoutineRunStatus;
  manual: boolean;
  /** Earliest admission (ms) for a spread start or a retry. Only rate
   * limits count towards ROUTINE_ADMIT_MAX_ATTEMPTS. */
  admitAfter?: number;
  admitAttempts?: number;
  /** #3125: pre-flights taken while the server was still loading sign-ins. */
  startingAttempts?: number;
  /** First tick a queued run was skipped because its target bot or room was
   * busy. Deferral behind a busy target is unbounded, so this timestamp is
   * what surfaces the wait instead of leaving the run looking freshly queued. */
  deferredAt?: number;
  /** When the one-per-run deferral notice was raised, so restarts and repeat
   * ticks stay quiet. */
  deferredNoticeAt?: number;
  /** Set when the run used its one automatic second start, and why; also when a limit's takeover started it again
   * (takeoverRetried: that second start is then still unused). Its next start's note reads it (retryNote). */
  retried?: RoutineRetryCause;
  /** A queued run starts no earlier than this. */
  retryAt?: number;
  /** How many times a limit sent this run on at once to another model (at most ROUTINE_LIMIT_TAKEOVERS of them by
   * another engine: routine-recovery.ts engineTakeovers). */
  limitTakeovers?: number;
  /** One of limitTakeovers went on on the conversation's own model, after a limit refused only Sagax's quick model of
   * that same engine: no other engine took it, so it is not counted against ROUTINE_LIMIT_TAKEOVERS. */
  limitModelRetry?: true;
  /** The model this run's next start runs on: the one that took it over when a limit refused its turn
   * (server/routines/routine-recovery.ts takeOver, read by startTurn). Absent: the bot's own, or Auto's pick. */
  limitTakeover?: RoutineUsageLimit["selection"];
  /** When the run's conversation goes back to its own model after limitTakeover moved it off: the reset of the limit
   * that refused that model (server/usage/limit-failover-host.ts takeOver records the return). */
  limitTakeoverUntil?: number;
  /** limitTakeoverUntil is Sagax's estimate: the engine that refused named no reset. */
  limitTakeoverEstimated?: true;
  /** `retried` was set by a limit's takeover (the note its start carries), not by the run's one automatic second
   * start, which is still unused (routine-recovery.ts usedRetry): a stall on the engine that took the run over, or a
   * wait for a reset after it, still gets it. */
  takeoverRetried?: true;
  /** When its current wait began; read only while the run is waiting. */
  waitingSince?: number;
  /** Times a restart cut this run and the next start resumed it in place
   * (at most once; a second cut fails it with ROUTINE_RESTARTED). */
  restartResumes?: number;
  /** #3065: the run went on once in its own thread after a turn that ended
   * on Grok refusing use_tool for one of its native tools (search_tool). */
  nativeToolContinued?: true;
  /** #4877: the run went on once in its own thread after a turn that ended
   * without its final message (failed tool steps after its last words, or
   * tool steps and no words). */
  finalMessageContinued?: true;
  /** Why this receipt exists. Kept optional so version-1 files migrate in place. */
  triggerSource?: RoutineRunTrigger;
  /** "app": a connected-app event started it; "wait": a wait's follow-up did
   * (its triggerSource stays "webhook", an outside event). */
  eventSource?: "app" | "wait";
  /** Its trigger keeps one conversation (routine-same-conversation.ts). */
  sameConversation?: true;
  webhookId?: string;
  deliveryId?: string;
  /** Snapshot the routine's reporting destination. Execution remains on the
   * separate `threadId` so recurring work never contaminates chat context. */
  sourceThreadId?: string;
  /** Where this run reports (its routine's destination, else the bot's main
   * thread when the run was made), never redirected by later edits. */
  resultsThreadId?: string;
  threadId?: string;
  startedAt?: number;
  /** #10587: the time of the start `startedAt` spent waiting for a place under the server's limit of turns at once
   * (routine-place-wait.ts), left out of the run limit. `since`: a wait still open. */
  placeWait?: { startedAt: number; ms: number; since?: number };
  finishedAt?: number;
  output?: string;
  /** Human-readable reason the detached execution is waiting. */
  attention?: string;
  /** Why a `nothing_to_report` run had nothing to do. */
  quietReason?: string;
  /** 2026-10-22: a completed run whose final message had nothing for the
   * person (server/routines/routine-report.ts): nothing is posted to their chat. */
  quiet?: true;
  /** #4234: the form (show_widget) this run drew for the person, moved into
   * the conversation it reports to: that row waits on the person until it
   * is answered (Today, the pinned row, the connector's list). */
  form?: { threadId: string; widgetId: string };
  error?: string;
  cost?: number | null;
  denials?: string[];
  /** #4219: the question cards this run drew in its source room (a keyed
   * ask_choice), outside its own conversation: closed with the run when it
   * is cancelled or superseded, and only those (another bot's or run's
   * cards in the room stay). */
  roomCards?: Array<{ threadId: string; messageId: string }>;
  /** 2026-10-26: what the routine's watch saw change (bounded, data), read
   * by the run's turn inside its fence (server/routines/routine-watch.ts). Set when
   * the watch woke the run, so a restart before the turn keeps the wake. */
  watchNote?: string;
  /** 2026-10-11: what the organization memory (Perspicax's duplicate
   * detector) said before the run started, when it found similar work. */
  memoryHint?: RoutineMemoryHint;
  /** 2026-10-26: this failure paused its routine (failed runs in a row). */
  autoPaused?: { failures: number };
  /** 2026-10-30: a proactive wake (server/proactive/proactive-wake.ts), not a routine:
   * the mode it was started in, the hops of the chain that led to it,
   * confined when an email woke it, accepted when a legacy proposal was
   * answered yes, dryRuns the write plans recorded before ordinary approval. */
  proactive?: RoutineRunProactive;
  /** 2026-11-01: the run completed, but not all of it went right (a step
   * the bot reported as failed or partial, a tool that kept failing, an
   * engine error, a teammate whose work failed). The reason, for the person:
   * shown as "Completed with problems", never a plain success. */
  problems?: string;
  /** Skipped steps to retain when the full report replaces its stored excerpt. */
  completionNotes?: string;
  /** #3479: the same problem as the routine's previous run (the bot's
   * SAME_PROBLEM line, or the same recorded problems): the row of the first
   * run with it is updated in place, nothing new is posted or rung. `count`
   * is how many runs in a row had it, this one included, since `since`.
   * `anyProblem` (#3695, #3910): a routine that repeats within a day counts
   * its runs with problems, whatever they said. */
  problemRepeat?: { firstRunId: string; since: number; count: number; anyProblem?: true };
  /** #4050: this run is the one of its streak that tells the person (its
   * one summary card, its alert, its ring), decided once when it finished
   * (RoutineManager.settleRepeatingStreak), whatever is read again later.
   * False on a problem run of its streak that does not tell; absent on a run
   * settled before #4050. */
  tellsStreak?: boolean;
  /** #3479: the first run without problems after `afterRuns` runs with them.
   * `firstRunId` (#4050): that streak's first run, its identity. */
  recovered?: { afterRuns: number; since: number; firstRunId?: string };
  /** 2026-11-03: the teammates this run handed work to and their threads. */
  handedTo?: RoutineRunHandoff[];
  /** 2026-11-01: a person started this run (Run now, run_routine from
   * their conversation): its card shows in the conversation from the start,
   * queued and running included, so they see what started. */
  startedBy?: "person";
  /** 2026-11-01: what a waiting run waits on: its teammates' work (the run
   * settles when that work ends, even without another turn), or absent for
   * a question or approval for the person. */
  waitingOn?: "teammates";
  /** #2939: when the host last drew a card this run's bot claimed without
   * drawing it; a later claim is checked from then on, restarts included. */
  claimCardAt?: number;
  /** Snapshot of the routine's confined access for this run. */
  access?: RoutineAccess;
  /** Items its routine's checks handed this run, so they are kept or released once it ends. */
  checkKey?: string;
  createdAt: number;
  seenAt?: number;
}

export interface ProactiveDryRunEntry {
  /** When the dry run was recorded (ms). */
  at: number;
  /** Tool or command the write would call. */
  tool: string;
  /** Short plan line (no secrets). */
  summary: string;
}

export interface RoutineRunProactive {
  mode: ProactiveMode;
  hops: number;
  sources: string[];
  confined?: true;
  accepted?: true;
  /** Write plans recorded before ordinary approval ran them. */
  dryRuns?: ProactiveDryRunEntry[];
  /** A wake on what the person chose (an accepted suggestion, a watch:
   * server/proactive/proactive-wake.ts wakeAlwaysReports) posts its report.
   * #3990: quiet like any run when nothing is for the person. */
  alwaysReport?: true;
  /** #3423: the Pulsatrix watches this wake reports, with their domain. */
  watches?: Array<{ id: string; domain: string; reads?: string[] }>;
  /** #4250 (S2): the level its events' writers set (the loudest of them):
   * what the wake tells the person carries it to the one attention policy. */
  level?: SignalLevel;
}

/** Similar work the organization memory knew of before a run (organization
 * server, server/memory/perspicax-memory.ts). Pointers and readable facts only. */
export interface RoutineMemoryHint {
  turn: string;
  checkedAt: number;
  duplicates: Array<{ hintId: string; pointer: string; day: string; who: string; score: number; readable: boolean; intent?: string; link?: string }>;
}

/** Which organization install a routine came from, its key in the package,
 * and each part's release and written hashes (server/packages/package-parts.ts). */
export interface RoutinePackageStamp {
  installId: string;
  key: string;
  parts: Record<RoutinePart, PartPair>;
}
