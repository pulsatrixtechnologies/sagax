import { type EffortLevel } from "../../shared/model-selection.ts";
import { type RoutineReadinessResult } from "../../shared/routine-readiness.ts";
import { type RoutineTargetLookup } from "./routine-target.ts";
import { type RoutineRun } from "./routine-run-types.ts";
import { type RoutineCodePrecheck, type RoutinePrecheck, type RoutinePrecheckFacts, type RoutinePrecheckVerdict } from "./routine-precheck.ts";
import { type RoutineWatchPrecheck } from "../../shared/routine-watch.ts";
import { type RoutineStartHooks } from "./routine-start.ts";
import { type AwayVerdict, type RoutineAwaySkips } from "./routine-away.ts";
import { type LoginDriver } from "../engines/login-types.ts";
import { type RoutineAlert, type RoutineFailureFacts } from "./routine-recovery.ts";
import type { SignalLedger } from "../proactive/signal-ledger.ts";
import { type RoutineUsageLimit } from "./routine-limit-words.ts";
import { type RoutineRunInterruptions } from "./routine-stops.ts";
import type { Routine, RoutineSuspendReason, RoutineAdmission, RoutineHandedOutOutcome, RoutineEnabledChange, RoutineChangeNote, RoutineClaimedCardContext, ROUTINE_CLAIM_ALREADY_OPEN } from "./routine-definition-types.ts";

export interface RoutineManagerOptions extends RoutineRunInterruptions, RoutineStartHooks, RoutineTargetLookup {
  /** #3990: this run's routine posts each completed result in the chat
   * (shared/routine-repeat.ts routinePostsEachResult, with the installation
   * default): its run is not told to say nothing. */
  postsEachResult?: (run: RoutineRun) => boolean;
  /** 2026-11-02: a bot's name, for a waiting line that names who a send goes to. */
  botName?: (botId: string) => string | undefined;
  file?: string;
  now?: () => number;
  /** Keyed frames only: every payload on this bus is `{ kind, … }`, which
   * is what lets the server number and replay them. */
  emit?: (payload: Record<string, unknown>) => void;
  /** A task for one run (it may name who the run is for). `run.runAs`: the
   * person the run acts for, who owns its thread on an organization server
   * (server/threads/thread-privacy.ts); else the bot owner. */
  createTask: (botId: string, title: string, activate?: boolean, run?: RoutineRun) => { threadId: string } | null;
  /** The zone a routine's daily times, windows and weekdays are read in (the
   * person's on an organization server), or undefined for the default. */
  timeZoneFor?: (routine: { botId?: string; runAs?: string }) => string | undefined;
  /** The language the person a routine runs for reads the app in: a run's
   * thread title writes its date in it (#1077). Undefined: English. */
  languageFor?: (routine: { botId?: string; runAs?: string }) => string | undefined;
  /** A bot routine is due within PREWARM_ENGINE_LEAD_MS: start the engine
   * of the conversation its run will use, so the run is not a cold start
   * (server/threads/thread-prewarm.ts). `threadId` is a task this manager reserved
   * for the run (createTask, below), or the joined conversation. Once per
   * occurrence, best effort. */
  prewarmEngine?: (routine: Routine, dueAt: number, threadId: string) => void;
  /** A hidden task for a scheduled run that has not started yet, so its
   * engine can be warmed (prewarmEngine). Without it, only a run that joins
   * a conversation is warmed. */
  reserveTask?: (botId: string, title: string, run: RoutineRun) => { threadId: string } | null;
  /** The run took its reserved task: tag it as that run's task. */
  claimReservedTask?: (botId: string, threadId: string, runId: string) => void;
  /** A task reserved for a run that did not start in time: remove it if it
   * is still empty, and close the engine warmed for it. */
  releaseReservedTask?: (botId: string, threadId: string) => void;
  /** When set, run this bot's routine in that existing conversation instead of
   * a new hidden task. Room goals never use it. */
  joinConversation?: (run: RoutineRun) => string | null;
  /** Whether that conversation is working right now. A run that joins a
   * busy conversation waits in the queue (deferred, visible on its card) and
   * starts once the conversation is free, instead of failing on it. */
  threadBusy?: (botId: string, threadId: string) => boolean;
  createGoalTask?: (groupId: string, title: string) => { threadId: string } | null;
  isResultsThread?: (botId: string, threadId: string) => boolean;
  /** Reuse a chosen routine.resultsThreadId, else the bot's main thread
   * (`main`: never saved on the routine, since the next run asks again), else
   * a Cloud guest's routine allocates its own. `forceNew` ignores the choice. */
  resolveResultsThread?: (routine: Routine, forceNew: boolean) => { threadId: string; main?: true } | undefined;
  /** Whether `threadId` can be the thread v0.1.98 to v0.1.107 saved on every
   * bot routine that had no destination of its own: its bot's oldest open
   * thread then, saved as if a person had chosen it. A file from then has it
   * cleared, once (clearFrozenResultsThreads). */
  frozenResultsThread?: (botId: string, threadId: string) => boolean;
  /** Compensate an uncommitted allocation, only while still empty. */
  discardResultsThread?: (botId: string, threadId: string) => void;
  /** Projects every durable transition into the source conversation. */
  onRunChanged?: (run: RoutineRun) => void;
  onRunFailed?: (run: RoutineRun, alert?: RoutineAlert | null) => void;
  /** #3130: a line the bot's chat with the person shows for this run (a run
   * blocked or skipped at pre-flight), in the person's language. */
  onRunNotice?: (run: RoutineRun, notice: { text: string; threadIds: string[] }) => void;
  /** Raised once when a queued run has waited out the deferral notice window. */
  onRunDeferred?: (run: RoutineRun, alert?: RoutineAlert) => void;
  /** Login-engine sign-in already expired ahead of scheduled or proactive
   * runs: notify the payer once (card + push), and pause those bots' due
   * runs for reconnect. Claude-shaped `claudeReconnect` stays for older
   * tests; prefer `engineReconnect`. */
  engineReconnect?: {
    /** Login driver of this bot's engine, or null when it is not one. */
    botDriver: (botId: string) => LoginDriver | string | null | undefined;
    payer: (botId: string) => string | null | undefined;
    /** Cheap file-marker check: that person's sign-in for this driver is expired. */
    /** #2384: with `botId`, the account that bot runs on; without, any of
     * the person's accounts on this driver. */
    expired: (principalId: string, driver: string, botId?: string) => boolean;
    /** Person to notify before due routines fire (once per person+engine). */
    onAheadNotify?: (principalId: string, detail: string, routineNames: string[], engineName: string, botIds: string[]) => void;
  };
  /** @deprecated Prefer engineReconnect. Kept for existing tests. */
  claudeReconnect?: {
    usesClaude: (botId: string) => boolean;
    payer: (botId: string) => string | null | undefined;
    expired: (principalId: string) => boolean;
    onAheadNotify?: (principalId: string, detail: string, routineNames: string[]) => void;
  };
  /** A failed attempt went back to the queue: what the attempt left pending must not reach its second start. */
  onRunRequeued?: (run: RoutineRun) => void;
  /** A bot run's failed turn, read by the usage-limit failover (server/limit-failover-host.ts routineLimit): null
   * when it is no limit; else the engine that really refused (the model the turn ran on, a wake's fast model
   * included), its reset, and, when `takeover` allows it, who runs the run now. A routine, a webhook run and a
   * proactive wake alike go on at once on that engine instead of failing. */
  usageLimit?: (run: RoutineRun, failure: string, facts: RoutineFailureFacts, takeover: boolean) => RoutineUsageLimit | null;
  /** A successful provider turn is intermediate while its peer work or
   * queued continuation still belongs to this detached execution. */
  hasPendingDelegations?: (threadId: string) => boolean;
  /** 2026-11-03: the run's thread holds a card only the person can settle
   * (a question, an approval, a proposal) that outlives the turn, such as
   * ask_choice raised in a routine run: the waiting line, else null. A turn
   * that ends on it leaves the run waiting for the person, never Completed. */
  awaitsPerson?: (threadId: string) => string | null;
  /** 2026-11-03: whether any card was drawn in the run's thread since it
   * started. A bot that says it showed a card when none exists fails its run
   * (routineClaimsCard), so the person is never told to look for nothing. */
  cardRaisedSince?: (threadId: string, since: number) => boolean;
  /** 2026-11-08 (QA 0.8.66 F4): the bot said it showed a card and none was
   * drawn. The host draws it for real (a question card in the run's thread
   * that carries the bot's words) and answers the run's waiting line, or null
   * when no card could be drawn (the run then fails as before). #4205: the
   * same for final words that leave several items to decide as text: one
   * card per item (routineClaimedCardChoices). #4233: `card.noHold`: the
   * cards hold nothing (a repeating routine's run, asksHoldNothing); the run
   * then ends normally and each answer arrives later as its own turn.
   * #5025: `card` also names the conversations of the routine's
   * earlier runs and the claim window's start: an ask an open card of the
   * bot for the person already carries draws nothing new, and when every
   * ask has one the host answers ROUTINE_CLAIM_ALREADY_OPEN (the run ends
   * with its words in its log). */
  raiseClaimedCard?: (threadId: string, claim: string, card?: RoutineClaimedCardContext) => string | null | typeof ROUTINE_CLAIM_ALREADY_OPEN;
  /** #4205: a run cancelled or superseded leaves none of its own question
   * cards open: each card drawn in its conversation since `since` (the
   * run's start) is closed (an answer to it starts nothing). A card drawn
   * before the run, in a conversation the run joined, stays. #4219:
   * `roomCards`, the cards it drew in its source room, are closed too,
   * those exactly. */
  closeRunCards?: (threadId: string, since: number, roomCards?: ReadonlyArray<{ threadId: string; messageId: string }>) => void;
  /** The job runtime still holds this run thread's teammate work and goes
   * on with it after a restart (docs/runtime-contract.md §5): a run waiting
   * on it stays waiting, and that work's resume completes it. */
  teammatesContinue?: (threadId: string) => boolean;
  /** Work this thread handed to another bot is still open, so its wait is not only on the person. */
  handedOffWorkLive?: (threadId: string) => boolean;
  /** 2026-11-01: what the work this run's thread handed out since the run
   * started came to (coordinator.handedOutOutcome, teammates named): the run
   * ends honestly from it, and a run whose work the runtime ended without a
   * turn on its thread (a relay, a stalled or expired tree) still settles. */
  handedOutOutcome?: (threadId: string, since: number) => RoutineHandedOutOutcome | null;
  /** 2026-11-01: something still works on this run's thread (its turn, a
   * dispatch, a parked resume, teammates it waits on). A running run with
   * none of it and no event for ROUTINE_TURN_LOST_MS ends as lost. Absent:
   * never judged lost. */
  turnAlive?: (botId: string, threadId: string) => boolean;
  /** Slice 6: awaited right before a queued run gets its task (organization
   * mode). A refusal fails the run; with `suspend` the routine is paused. */
  admit?: (run: RoutineRun, routine: Routine | undefined) => Promise<RoutineAdmission>;
  /** Slice 6: raised once when a routine becomes suspended. */
  onSuspended?: (routine: Routine, run: RoutineRun | null, reason: RoutineSuspendReason) => void;
  /** Slice 6: raised when a suspension is cleared. */
  onResumed?: (routine: Routine) => void;
  /** 2026-11-04: why a routine model cannot be saved for this bot (not
   * offered by its engine, turned off), or null. Absent: any id that reads. */
  checkModel?: (botId: string, model: string) => string | null;
  checkEffort?: (botId: string, effort: EffortLevel, model?: string) => string | null;
  /** Readiness probes run beside the pass, after admission and before createTask. */
  readiness?: (routine: Routine, run: RoutineRun, mode: "run" | "check") => Promise<RoutineReadinessResult>;
  /** Replaces the pure pre-check evaluator (tests, later wired checks). It
   * runs under ROUTINE_PRECHECK_TIMEOUT_MS; a throw or timeout fails the run. */
  evaluatePrecheck?: (precheck: RoutinePrecheck, facts: RoutinePrecheckFacts) => Promise<RoutinePrecheckVerdict> | RoutinePrecheckVerdict;
  /** 2026-10-26: reads a watch pre-check (server/routines/routine-watch.ts). Runs
   * beside the scheduler pass. The evaluator bounds environment startup
   * separately from the check. Absent: a watch fails its run. */
  evaluateWatch?: (routine: Routine, watch: RoutineWatchPrecheck, run: RoutineRun) => Promise<RoutinePrecheckVerdict>;
  /** What this routine works from was left by a confined turn, so a run no check of it starts is confined
   * (index-leaves/botmailConfined.ts). */
  startsConfined?: (routine: Pick<Routine, "botId" | "precheck">) => boolean;
  /** 2026-11-05 (#2018): runs a code pre-check by name (routine-precheck.ts
   * ROUTINE_CODE_CHECKS), beside the pass like a watch, under
   * ROUTINE_CODE_CHECK_TIMEOUT_MS. Absent: such a routine fails its run. */
  evaluateCode?: (routine: Routine, precheck: RoutineCodePrecheck, run: RoutineRun) => Promise<RoutinePrecheckVerdict>;
  /** A routine with a watch was deleted: its kept state goes too. */
  forgetWatch?: (routineId: string) => void;
  /** #4250 (S7): the person's last answers to this routine's keyed cards,
   * by card kind, as the run's prompt section
   * (server/proactive/answer-learning.ts answerLearningNote). */
  answersNote?: (run: RoutineRun) => string | undefined;
  /** 2026-10-15: a routine turned on or off from a conversation (a routine
   * card, its Undo, the person's switch while the conversation is open).
   * Changes made elsewhere (the console, a deleted bot) never call it. */
  onEnabledChanged?: (routine: Routine, change: RoutineEnabledChange) => void;
  /** 2026-10-21 a bot created, updated or deleted a routine from a
   * conversation; its named line goes there (server/routines/routine-chat-events.ts).
   * `updated` is a definition edit, never a bare on/off flip (onEnabledChanged
   * carries those). Changes with no conversation (console, API) do not call it. */
  onRoutineChanged?: (routine: Routine, change: RoutineChangeNote) => void;
  /** 2026-10-16: whether the routine's person is there now, for a routine
   * with onlyWhenPresent (server/routines/routine-away.ts). Absent: unknown (runs). */
  presence?: (routine: Routine) => AwayVerdict;
  /** 2026-10-16: the person is back; `skips` is what was skipped meanwhile. */
  onAwaySkipsReported?: (routine: Routine, skips: RoutineAwaySkips) => void;
  /** #4250: the signal ledger that keeps who was told an engine expired and
   * a bot's owner notices. Absent: one in memory (the file's own copy still
   * carries them across a restart). */
  signals?: SignalLedger;
  /** #4250: whose ledger a bot's notice goes in (the run's person, else the
   * bot's owner). */
  personOf?: (who: { botId: string; runAs?: string }) => string | undefined;
  onFolderChanged?: (botId: string, from: string | string[], to: string | null) => string[];
  /** The folders this bot's webhooks and app triggers sit in. */
  triggerFoldersOf?: (botId: string) => string[];
  /** A routine that starts from a webhook or an email was removed, or its
   * schedule stopped being a trigger. The owned webhook is deleted with it. */
  onTriggerRoutineRemoved?: (routine: Routine) => void;
  /** A trigger routine changed (name, instructions, bot, where it runs, or
   * whether it is on). The owned webhook follows. Create does not call this:
   * the confirmation path attaches the webhook itself. */
  onTriggerRoutineUpdated?: (routine: Routine) => void;
  /** The desktop app launch this server belongs to. The desktop restarts its
   * server within one launch (crash recovery, switching back to a workspace),
   * and that is not the app starting, so startup runs happen once per launch.
   * Without one, as on a standalone server, every process start counts. */
  launchId?: string;
  /** What a run needs before it starts (its cloud computer awake and answering):
   * null when nothing, else resolves null when ready or with why the run cannot
   * start. `preparing` is the run's line meanwhile. Only a run nobody started
   * by hand is held; the signal aborts once the run no longer waits to start. */
  prepareRun?: import("./routine-run-gate.ts").RunPreparation<RoutineRun>;
  preparing?: string;
}
