import type { AccountPick } from "../../shared/account-switch.ts";
import type { LimitFailoverLine } from "../../shared/limit-failover.ts";
import type { ModelSelection } from "../../shared/wire.ts";
import type { ConfinedBy } from "../../shared/confined-by.ts";
import type { EngineRefusal } from "../engines/engine-refusals.ts";
import type { AccountRetry, LimitCandidate, LimitDispatch, LimitEngine, LimitFailoverStore } from "./limit-failover.ts";

/** The request a person's own message started (directRequestOwners). */
export interface LimitRequest {
  messageId?: string;
  turnId: string | null;
  stopped?: boolean;
  origin?: { kind: string };
}

export interface LimitFailoverHostDeps {
  store: LimitFailoverStore;
  now: () => number;
  /** On unless SAGAX_LIMIT_FAILOVER=0. */
  enabled: () => boolean;
  engineName: (instanceId: string) => string;
  engine: (instanceId: string) => LimitEngine | undefined;
  /** Every engine a turn of this speaker may run on, in catalog order: the
   * organization's allowedEngines and policy, sign-ins and keys, the
   * approval mode and the tools the thread needs (autoEnginesFor). */
  candidates: (botId: string, threadId: string, speaker: unknown) => Promise<LimitCandidate[]>;
  /** Whether this candidate can serve with the person's own account and a hosted model. */
  personalAccount?: (candidate: LimitCandidate) => boolean;
  /** The same list from what is known now, without reading the engines again:
   * a routine run's failure decides at once who takes it over (routineLimit).
   * Absent: no routine run is taken over. */
  candidatesNow?: (botId: string, threadId: string, speaker: unknown) => LimitCandidate[];
  /** A limit refused one model this payer's turn ran on instead of its
   * conversation's own (a wake's or a call's fast model of the same engine):
   * that model is not picked again for this payer before `until`, and the
   * engine's other models stay theirs (Auto's refusal memory). */
  refuseModel?: (payer: string, selection: ModelSelection, until: number) => void;
  /** J4 plan usage: until when a plan window of this engine is spent for this payer (used at 100 % with no extra
   * usage or credit left, with the reset its provider reported), from the last usage report Sagax read (an app's, or
   * the server's own while one is spent: plan-report-watch.ts); null when none is known. A report is only a hint (an
   * early reset, a top-up it shows only later, an allowance it does not show): Sagax's quick pick skips such an engine,
   * and so does a mode's or Auto's (M-20261126-101). A refusal on it that names no reset is still held for Sagax's
   * estimate, never until that window's reset. A backup and a run's takeover read only the refusals Sagax saw for
   * other providers; same-provider accounts rotate on the report too (#2192). */
  planLimitUntil?: (payer: string, instanceId: string) => number | null;
  /** #2192: fullest window used-percent (0–100) from the last plan usage
   * report for this payer and instance; null when unknown. A backup of
   * another provider is ranked by it (more headroom first). */
  planUsedPercent?: (payer: string, instanceId: string) => number | null;
  /** #5014: which of the accounts of the conversation's provider that offer
   * its model (`pool`, in the order of Providers) runs this turn, and why,
   * by the person's strategy for that provider (account-switch-host.ts).
   * Absent: High-water's simple rule on the plan report's used percent. */
  accountChoice?: (input: {
    botId: string; threadId: string; speaker: unknown; payer: string;
    driverKind: string; current: string; pool: string[];
  }) => { instanceId: string; pick: AccountPick } | null;
  /** #5014: the same provider's accounts with room, best first, by the
   * person's strategy: the order a limit's backup tries them in. */
  accountRank?: (payer: string, driverKind: string, pool: string[]) => string[];
  /** #5014: the account a conversation's turn took and why, in one line (the
   * model chip and the turn's activity). `moved`: the account changed. */
  noteAccountPick?: (botId: string, threadId: string, pick: AccountPick, moved: boolean) => void;
  /** A turn on this engine just worked for this payer: a plan window Sagax
   * read as spent for it is not (extra-usage credits, a plan upgrade, an
   * early reset), so Sagax's own picks may land on it again. */
  planWorked?: (payer: string, instanceId: string) => void;
  /** The bot's own backups, then the organization's default engine. */
  preferred: (botId: string, threadId: string) => Array<{ instanceId: string; model?: string }>;
  config: (instanceId: string) => { environment?: Record<string, string>; access?: string } | undefined;
  payer: (botId: string, speaker: unknown) => string;
  /** Account-scoped refusal, including the latest verified sign-in facts. */
  refusal?: (botId: string, threadId: string, speaker: unknown, instanceId: string) => EngineRefusal | undefined;
  /** The bot owner's plan pays for a member's turn (J4). */
  ownerPays?: (botId: string, speaker: unknown) => boolean;
  /** The model the thread runs on now; null when it is gone. */
  threadSelection: (botId: string, threadId: string) => ModelSelection | null;
  /** The thread still runs a turn (the failed one settling, or a newer one). */
  busy: (botId: string, threadId: string) => boolean;
  accountRetryFinished?: (botId: string) => void;
  prepareReconnectNotice?: (threadId: string, line: LimitFailoverLine) => (() => void) | undefined;
  /** Moves the thread (not the bot); the refusal in words, or null once done. */
  /** `back`: the conversation goes back to the engine it left (a hidden
   * provider it was on stays its own, D-20261126-018). */
  switchThread: (botId: string, threadId: string, to: ModelSelection, back?: boolean) => string | null;
  /** One row in the thread. A switch and a return are transparent (the maintainer,
   * 2026-10-29): a hidden `notice:` row and a line in the Events lens; only
   * a wait the person must know of reads in the chat. Auto's own switch is
   * `switched` to "Auto". */
  note: (threadId: string, line: LimitFailoverLine) => void;
  /** Turns this turn's failure row (its own, or the last written since the
   * turn was dispatched) into the line; appends it when there is none. */
  replaceFailure: (threadId: string, turnId: string | undefined, line: LimitFailoverLine, since: number) => void;
  /** #4233: the turn's engine is out of credit and `backup` runs in its
   * place: the person who can add credit is told once (engine-fallback-card.ts). */
  onCreditFallback?: (dispatch: LimitDispatch, threadId: string, backup: ModelSelection) => void;
  request: (threadId: string) => LimitRequest | undefined;
  /** Sends the person's message again on the thread's engine now; false
   * when it is no longer the latest, or the thread is busy or gone. A coordinator answer satisfies an account retry. */
  resend: (botId: string, threadId: string, messageId: string, speaker: unknown, trigger: unknown,
    resume?: { turnId?: string; accountRetry?: AccountRetry }) => Promise<boolean>;
  /** Auto: the model this thread's turn ran on is not picked again for this
   * payer before `until` (its usage limit's reset). */
  autoRefuse?: (threadId: string, payer: string, until: number) => void;

  /** Starts the routine again on the backup. `fromRunId` is the waiting,
   * queued or failed run this failover replaces; the host cancels it first
   * so the new run is not stuck behind a reconnect / usage wait. `setOff`:
   * what `setOffByRun` said of the run a scheduled resume replaces. */
  rerunRoutine: (routineId: string, fromRunId?: string, setOff?: { confined?: ConfinedBy }) => boolean;
  /** Whether a run started again in place of this one is confined (index-leaves/botmailConfined.ts setOff). */
  setOffByRun?: (runId: string) => { confined?: ConfinedBy };
  /** Cancels a waiting or queued park without starting a new run (no-backup
   * wait path: the scheduled resume owns the restart). */
  clearRoutineRun?: (runId: string) => void;
  /** #3552: the person's message in this conversation is now held and goes
   * again at the reset: one way to resume, so a "Continue at" automation
   * made for it before is dropped. */
  messageHeld?: (botId: string, threadId: string) => void;
  /** Schedules `run` in `ms`; the default is an unref'd timer. */
  after?: (ms: number, run: () => void) => { cancel(): void };
}
