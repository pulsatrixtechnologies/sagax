// What an unattended routine run's failure turns into: a passing failure starts the run once more after a short wait, a
// busy target is waited for, a limit another engine can take goes on there at once, a usage limit with a known reset
// is waited out, and what only the owner can fix fails at once and is told to them once per bot and cause, until one
// of that bot's runs completes.
import type { RuntimeEvent } from "../../shared/runtime-events.ts";
import type { RoutineRetryCause } from "../../shared/routines.ts";
import { CLAUDE_SIGN_IN_EXPIRED, claudeCreditsExhausted } from "../drivers/claude-errors.ts";
import {
  engineNameFromReconnectFailure,
  engineNeedsReconnecting,
  engineReconnectAheadDetail,
  isEngineReconnectCondition,
} from "../engines/engine-reconnect-ahead.ts";
import { classifyError, needsReconnect, USAGE_LIMIT } from "../drivers/retry.ts";
import { limitResetFromText } from "../usage/limit-reset-time.ts";
import { isEngineEmptyFailure } from "../peers/incidents.ts";
import {
  routineBusyStoppedText, routineBusyWaitingText, routineLimitCreditsText, routineLimitStoppedText, routineLimitSwitchedText,
  routineLimitUnknownEngineText, routineLimitWaitingText, routineRetryFailedText, routineRetryText,
  isStreamIdleFailure, routineStreamIdleRetryText, routineStreamIdleRetryFailedText,
  type RoutineLimitWordsOptions, type RoutineUsageLimit,
} from "./routine-limit-words.ts";
import type { RoutineRun } from "./routine-run-types.ts";
import { hostTimeZone } from "../turns/turn-clock.ts";
import { namesMissingPermission } from "./routine-step-failure.ts";

export type RoutineOwnerCause = "signed_out" | "credits" | "usage_limit" | "setup";

/** What is known about a failure besides its words: a cause the server words itself, and the engine's own flags. */
export interface RoutineFailureFacts {
  cause?: "stalled" | "busy";
  stopReason?: string | null;
  setup?: boolean;
  stalled?: boolean;
  limitResetsAt?: number;
  /** Model-only refusal (Claude extra-usage credits, one model's weekly window). */
  limitScope?: "model";
  /** The limit as the limit failover host read it from the turn it saw dispatched: which engine refused, its reset,
   * and who takes the run over now, if anyone (server/limit-failover-host.ts routineLimit). */
  limit?: RoutineUsageLimit;
  /** The next run a recurring routine's schedule starts, when this run was started by that schedule, and one interval of the schedule. */
  nextScheduled?: { at: number; interval: number };
}

/** A run a limit refused goes on another engine at most this many times (A, then B, then C). */
export const ROUTINE_LIMIT_TAKEOVERS = 2;

/** The takeovers by another engine (or by Auto's next pick) a run had: the one retry on its conversation's own model,
 * after a limit refused only Sagax's quick model of that same engine, is not one, so two backup engines are left. */
export function engineTakeovers(run: Pick<RoutineRun, "limitTakeovers" | "limitModelRetry">): number {
  return Math.max(0, (run.limitTakeovers ?? 0) - (run.limitModelRetry ? 1 : 0));
}

export type RoutineFailureClass =
  | { kind: "retry"; cause: Exclude<RoutineRetryCause, "usage_limit"> }
  | { kind: "busy" }
  | { kind: "owner"; cause: RoutineOwnerCause; resetsAt?: number }
  | { kind: "final" };

/** A failure notification's own words; null stays quiet because the owner was already told. */
export interface RoutineAlert { detail: string }

export interface RoutineOwnerNotice { botId: string; cause: RoutineOwnerCause | "engine_org_account" | "engine_artifacts" | "skill_missing" | "flow_plan" | "mcp_missing" | "perspicax_profile" | "computer_offline" | "trigger_unreachable" | "probe_error"; at: number }

export type RoutineRecovery =
  | { queued: true; alert?: RoutineAlert }
  | { queued: false; error: string; alert?: RoutineAlert | null }
  /** Pause until the person reconnects Claude; the run is not lost and does not fail. */
  | { waiting: true; attention: string; alert?: RoutineAlert | null };

const RETRY_MS = 15_000;
const RATE_LIMIT_RETRY_MS = 60_000;
export const ROUTINE_BUSY_RECHECK_MS = 30_000;
export const ROUTINE_BUSY_WAIT_MS = 60 * 60_000;
/** Past this, a usage limit fails the run instead: the routine's next scheduled runs come sooner. */
export const ROUTINE_LIMIT_WAIT_MS = 12 * 60 * 60_000;
const AFTER_RESET_MS = 60_000;
const WEEK_MS = 7 * 24 * 60 * 60_000;
/** startTurn's codes for a bot or thread that is busy for now. */
const BUSY_CODES = new Set(["thread_busy", "thread_limit", "workspace_busy", "settling"]);
const OWNER_CAUSES = new Set<string>(["signed_out", "credits", "usage_limit", "setup", "engine_org_account", "engine_artifacts", "skill_missing", "flow_plan", "mcp_missing", "perspicax_profile", "computer_offline", "trigger_unreachable", "probe_error"]);

/** Codex's ChatGPT workspace routing lookup: passing, unlike its "unauthorized" variant (a sign-in problem). */
const ROUTING_LOOKUP = /\bworkspace routing discovery (?:failed|timed out)\b/i;

import { OUT_OF_CREDITS } from "../../shared/engine-limit-words.ts";

const OWNER_ACTION: Record<Exclude<RoutineOwnerCause, "setup" | "usage_limit">, string> = {
  signed_out: "This bot's engine is signed out. Sign in again in Settings → Model providers.",
  credits: "This bot's engine account is out of credit. Add credit with the provider, or choose another engine for this bot.",
};

const FIRST_START: Record<RoutineRetryCause, string> = {
  stalled: "stopped when its engine stalled", restarted: "was cut off when Sagax restarted", rate_limited: "was stopped by a rate limit",
  provider: "failed on a temporary engine error", usage_limit: "was refused by the engine's usage limit",
  empty_response: "ended with an empty model response (reasoning only or no final answer)",
};

export function classifyRoutineFailure(failure: string, facts: RoutineFailureFacts = {}): RoutineFailureClass {
  if (facts.cause === "busy") return { kind: "busy" };
  if (facts.cause === "stalled" || facts.stalled) return { kind: "retry", cause: "stalled" };
  // The run's own step cap takes precedence over a generic provider quota token (#1946).
  if (/^Stopped after \d+ (?:steps|tool calls) without a final answer\b/i.test(failure)) return { kind: "final" };
  // reasoning_only / empty model: one automatic retry of the same turn.
  if (facts.stopReason === "reasoning_only" || facts.stopReason === "empty_turn" || isEngineEmptyFailure(failure)) {
    return { kind: "retry", cause: "empty_response" };
  }
  const { reason, transient } = classifyError({ text: failure });
  if (OUT_OF_CREDITS.test(failure)) return { kind: "owner", cause: "credits" };
  // Claude extra-usage credits: model-only, no reset to wait for. Never a plan
  // window. Detected by the words (and optional model scope), not as a
  // reconnect condition (D-20261130-040).
  if (claudeCreditsExhausted(failure) && (facts.limitScope === "model" || !facts.limitResetsAt) &&
    (facts.stopReason === "quota" || reason === "quota" || /extra usage/i.test(failure))) {
    return { kind: "owner", cause: "credits" };
  }
  if (facts.limitResetsAt || facts.stopReason === "quota" || USAGE_LIMIT.test(failure)) {
    // An engine that names its reset only in its words (an ACP error's "Your
    // plan resets at ...") still holds until then, never for the generic
    // refusal TTL: the conversation goes back to it once the limit resets.
    const resetsAt = facts.limitResetsAt ?? limitResetFromText(failure, Date.now());
    return { kind: "owner", cause: "usage_limit", ...(resetsAt ? { resetsAt } : {}) };
  }
  // #4877: a bare 403 whose words name a permission the account lacks
  // ("You do not have permission (Inquire)", a security role) is a service
  // refusing the call, not the engine signed out: no new sign-in of the
  // engine fixes it, so the run stops and says which permission, instead of
  // waiting for a reconnect that never comes. A scope refusal the classifier
  // reads as `permission` keeps its reconnect invitation (#4720).
  if (reason === "auth" && facts.stopReason !== "auth_required" && namesMissingPermission(failure)) return { kind: "final" };
  if (isEngineReconnectCondition(failure) || facts.stopReason === "auth_required" || needsReconnect(reason)) return { kind: "owner", cause: "signed_out" };
  if (reason === "quota") return { kind: "owner", cause: "credits" };
  if (facts.setup || facts.stopReason === "update_required" || facts.stopReason === "setup_required") return { kind: "owner", cause: "setup" };
  if (reason === "rate_limited") return { kind: "retry", cause: "rate_limited" };
  if (transient || ROUTING_LOOKUP.test(failure)) return { kind: "retry", cause: "provider" };
  return { kind: "final" };
}

export function dispatchRefusal(error: unknown): RoutineFailureFacts {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && BUSY_CODES.has(code) ? { cause: "busy" } : {};
}

export function engineFacts({ setup, stalled, limitResetsAt, limitScope }: RuntimeEvent & { type: "runtime.error" }): RoutineFailureFacts {
  return { setup, stalled, limitResetsAt, ...(limitScope === "model" ? { limitScope } : {}) };
}

/** The run used its one automatic second start. A limit's takeover records why its own start came (`retried`, for the
 * start's note) but is not that second start (`takeoverRetried`): a stall on the engine that took the run over, or a
 * wait for a reset after it, still has it. */
export function usedRetry(run: Pick<RoutineRun, "retried" | "takeoverRetried">): boolean {
  return run.retried !== undefined && run.takeoverRetried !== true;
}

/** Queues the run's one second start; false when it already had it or is not a bot's run. A usage limit's wait
 * passes its own line (which engine, and when the run starts again). `words`: the person's language and zone. */
export function requeueOnce(run: RoutineRun, cause: RoutineRetryCause, failure: string, now: number,
  at = now + (cause === "rate_limited" ? RATE_LIMIT_RETRY_MS : RETRY_MS), attention?: string, words: RoutineLimitWordsOptions = {}): boolean {
  if (run.target !== "bot" || usedRetry(run)) return false;
  run.status = "queued";
  run.retried = cause;
  delete run.takeoverRetried;
  run.retryAt = at;
  run.attention = (attention ?? (cause === "usage_limit"
    ? routineLimitUnknownEngineText({ ...words, timeZone: words.timeZone ?? hostTimeZone() }, at)
    : isStreamIdleFailure(failure) ? routineStreamIdleRetryText(words) // #10558: said plainly, not the raw engine words
      : routineRetryText(cause, failure, words))).slice(0, 500);
  delete run.error;
  return true;
}

/** A limit refused the run's turn and another engine can run it: the run starts again at once, in its own thread,
 * on the model that takes it over (startTurn reads `limitTakeover`). No failure and no notice: its status line, the
 * notice row in its thread and the Events lens say where it went on. */
function takeOver(run: RoutineRun, limit: RoutineUsageLimit & { to: string }, now: number, words: RoutineLimitWordsOptions): void {
  run.status = "queued";
  run.retryAt = now;
  // Its start tells the engine why the first one stopped (retryNote); the run's one automatic retry stays unused.
  if (run.retried === undefined) {
    run.retried = limit.kind === "rate_limited" ? "rate_limited" : "usage_limit";
    run.takeoverRetried = true;
  }
  run.limitTakeovers = (run.limitTakeovers ?? 0) + 1;
  if (limit.sameEngine) run.limitModelRetry = true;
  if (limit.selection) run.limitTakeover = { ...limit.selection };
  else delete run.limitTakeover;
  // When its conversation goes back to its own model (startTurn hands it to the limit failover's takeOver).
  if (limit.selection && limit.returnsAt !== undefined) {
    run.limitTakeoverUntil = limit.returnsAt;
    if (limit.returnsEstimated) run.limitTakeoverEstimated = true;
    else delete run.limitTakeoverEstimated;
  } else {
    delete run.limitTakeoverUntil;
    delete run.limitTakeoverEstimated;
  }
  run.attention = routineLimitSwitchedText(limit, words).slice(0, 500);
  delete run.error;
}

/** Past this, a reset is not waited for (ROUTINE_LIMIT_WAIT_MS), and an estimate never is: when the run starts again after a
 * limit nothing took it over from, and on which engine. The engine that refused was standing in for the bot's own
 * (`home`): the earlier of the two real resets, the bot's own engine on a tie; else the refused engine's. */
function limitWait(limit: RoutineUsageLimit, now: number): { at: number; reset: number; home: boolean; on: string } | null {
  const resets = [
    ...(limit.home && !limit.home.estimated ? [{ reset: limit.home.resetsAt, home: true, on: limit.home.name }] : []),
    ...(!limit.estimated ? [{ reset: limit.resetsAt, home: false, on: limit.from }] : []),
  ].filter(({ reset }) => reset + AFTER_RESET_MS > now && reset - now <= ROUTINE_LIMIT_WAIT_MS)
    .sort((left, right) => left.reset - right.reset || Number(right.home) - Number(left.home));
  const first = resets[0];
  return first ? { at: first.reset + AFTER_RESET_MS, reset: first.reset, home: first.home, on: first.on } : null;
}

/** The next scheduled run falls within one interval after this reset, so a replay at the reset would repeat that run. */
function nextCovers(reset: number | undefined, next: RoutineFailureFacts["nextScheduled"]): boolean {
  return reset !== undefined && next !== undefined && next.at <= reset + next.interval;
}

/** The second start's own line, so a run that already did part of its work does not do it twice. */
export function retryNote(cause: RoutineRetryCause): string {
  return `[Sagax: this run's first start ${FIRST_START[cause]} before it finished. If it already did part of the work, ` +
    "check what it did (files, messages sent, anything started) so nothing is done twice; then finish the routine.]";
}

/** #4250: where "told once per bot and cause" is kept: the routine manager's
 * signal ledger (on disk, per person), or a plain list (tests, a reader of
 * the previous file format). */
export interface OwnerNoticeBook {
  /** True the first time (bot, cause) is told; it is then told. */
  first(botId: string, cause: RoutineOwnerNotice["cause"], at: number): boolean;
}

export function firstOwnerNotice(notices: RoutineOwnerNotice[] | OwnerNoticeBook, botId: string, cause: RoutineOwnerNotice["cause"], at: number): boolean {
  if (!Array.isArray(notices)) return notices.first(botId, cause, at);
  if (notices.some((notice) => notice.botId === botId && notice.cause === cause)) return false;
  notices.push({ botId, cause, at });
  return true;
}

/** What a failed attempt becomes. A queued run is changed in place; a failing one is the caller's to fail with `error`.
 * `words`: the language and zone of the person the run is for (its notices are theirs to read). */
export function recoverRun(run: RoutineRun, failure: string, facts: RoutineFailureFacts, now: number, notices: RoutineOwnerNotice[] | OwnerNoticeBook,
  words: RoutineLimitWordsOptions = {}, beforeTellingRun = false): RoutineRecovery {
  const said: RoutineLimitWordsOptions = { ...words, timeZone: words.timeZone ?? hostTimeZone() };
  // The engine that refused, as the limit failover host saw it dispatched (a wake's fast model on another engine,
  // say), never "this bot's engine" by guess.
  const limit = run.target === "bot" ? facts.limit : undefined;
  if (limit?.to) {
    takeOver(run, { ...limit, to: limit.to }, now, said);
    return { queued: true };
  }
  let verdict: RoutineFailureClass = run.target === "bot" ? classifyRoutineFailure(failure, facts) : { kind: "final" };
  // A spent quota the host read from the engine (its words, its stop, its reset) is one, whatever the words say.
  if (limit?.kind === "quota" && verdict.kind !== "owner") verdict = { kind: "owner", cause: "usage_limit" };
  // #10558: a quiet stream is said plainly, not as a raw engine error.
  const again = usedRetry(run)
    ? (isStreamIdleFailure(failure) ? routineStreamIdleRetryFailedText(said) : routineRetryFailedText(failure, said))
    : failure;
  if (verdict.kind === "busy") {
    run.deferredAt ??= now;
    if (now - run.deferredAt >= ROUTINE_BUSY_WAIT_MS) return { queued: false, error: routineBusyStoppedText(ROUTINE_BUSY_WAIT_MS / 60_000, failure, said) };
    run.status = "queued";
    run.retryAt = now + ROUTINE_BUSY_RECHECK_MS;
    run.attention = routineBusyWaitingText(failure, said).slice(0, 500);
    delete run.error;
    return { queued: true };
  }
  if (verdict.kind === "retry") {
    return requeueOnce(run, verdict.cause, failure, now, undefined, undefined, said) ? { queued: true } : { queued: false, error: again };
  }
  if (verdict.kind === "final") return { queued: false, error: again };
  // Once per bot and cause (firstOwnerNotice), used up only by the run that
  // says it: a wait says its cause the first time, as always.
  let met: boolean | undefined;
  const first = (): boolean => (met ??= firstOwnerNotice(notices, run.botId, verdict.cause, now));
  // #3990: a run told by its streak before its telling run keeps its words
  // (RoutineManager.problemAlert silences them) and leaves the once per bot
  // and cause to the run that is told, so one bot's problem rings once.
  const told = (): boolean => beforeTellingRun || first();
  if (verdict.cause === "usage_limit") {
    if (limit) {
      // The engine's own reset (the host also reads it from the engine's words), never an estimate passed off as one;
      // the bot's own engine's when the one that refused stood in for it and comes back first.
      const wait = limitWait(limit, now);
      // The next scheduled run, due within one interval after the reset, does this work: no replay at the reset.
      if (wait && !nextCovers(wait.reset, facts.nextScheduled)) {
        const text = routineLimitWaitingText(limit, wait.at, said, wait.on);
        if (requeueOnce(run, "usage_limit", failure, now, wait.at, text)) {
          // Back on the bot's own engine, never on the backup that refused: its conversation goes back there at the
          // reset (the limit failover's beforeTurn), so the next start names no takeover model.
          if (wait.home) {
            delete run.limitTakeover;
            delete run.limitTakeoverUntil;
            delete run.limitTakeoverEstimated;
          }
          return { queued: true, ...(first() ? { alert: { detail: text } } : {}) };
        }
      }
      // The run's own error says it too (its row, any tool reading runs); the engine's raw words stay in its thread.
      const text = routineLimitStoppedText(limit, said);
      return { queued: false, error: text, alert: told() ? { detail: text } : null };
    }
    const reset = verdict.resetsAt;
    if (reset && !nextCovers(reset, facts.nextScheduled) && reset > now && reset - now <= ROUTINE_LIMIT_WAIT_MS) {
      const at = reset + AFTER_RESET_MS;
      const text = routineLimitUnknownEngineText(said, at);
      if (requeueOnce(run, "usage_limit", failure, now, at, text)) return { queued: true, ...(first() ? { alert: { detail: text } } : {}) };
    }
    return { queued: false, error: failure, alert: told() ? { detail: routineLimitUnknownEngineText(said) } : null };
  }
  // Auth expired / signed out: pause until reconnect. No failed status, so the
  // proactive waker never loops on the same cause (Claude, Codex, Grok, Kimi,
  // or the generic signed-out line). Extra-usage credits are a limit: the
  // host's takeover (limit?.to above) moves the run, else the credits surface
  // below says so (D-20261130-040).
  if (verdict.cause === "signed_out") {
    const engine = engineNameFromReconnectFailure(failure);
    delete run.error;
    delete run.retryAt;
    delete run.retried;
    return {
      waiting: true,
      attention: engineNeedsReconnecting(engine),
      alert: first() ? { detail: engineReconnectAheadDetail(engine) } : null,
    };
  }
  // The engine the host saw refuse, by its name: a quick model Sagax picked is skipped for quick turns (no advice to
  // change the bot's engine), a backup standing in for the bot's own engine names when that one comes back.
  // The bot's own engine out of credit keeps the engine's own words (the provider's detail and what to add, #1995).
  if (verdict.cause === "credits" && limit && (limit.detour || limit.home)) {
    const text = routineLimitCreditsText(limit, said);
    return { queued: false, error: text, alert: told() ? { detail: text } : null };
  }
  const action = verdict.cause === "setup" ? failure : OWNER_ACTION[verdict.cause];
  return { queued: false, error: failure, alert: told() ? { detail: action } : null };
}

export { isEngineReconnectCondition, CLAUDE_SIGN_IN_EXPIRED };

export function loadOwnerNotices(value: unknown): RoutineOwnerNotice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((notice) => typeof notice?.botId === "string" && OWNER_CAUSES.has(notice.cause) && Number.isFinite(notice.at)
    ? [{ botId: notice.botId, cause: notice.cause as RoutineOwnerNotice["cause"], at: notice.at as number }] : []).slice(-500);
}

export function weekRuns(runs: readonly RoutineRun[], routineId: string, now: number): { ok: number; total: number } | undefined {
  let ok = 0, total = 0;
  for (const run of runs) {
    if (run.routineId !== routineId || !["completed", "failed", "missed"].includes(run.status) || (run.finishedAt ?? run.createdAt) < now - WEEK_MS) continue;
    total += 1;
    // Completed with problems (2026-11-01) is not a clean run.
    if (run.status === "completed" && !run.problems) ok += 1;
  }
  return total ? { ok, total } : undefined;
}
