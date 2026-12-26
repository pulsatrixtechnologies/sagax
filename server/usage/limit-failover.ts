// Automatic backup when an engine's usage limit refuses a turn. The turn
// continues on the backup engine when one runs out, adapted to the rule of
// 2026-10-19: no card, the turn continues at once on another engine the
// person really has.
//
//   - Which engines may take over is the host's (server/usage/limit-failover-host.ts):
//     the engines a turn of this speaker could run on (sign-ins, keys,
//     the organization's engines, allowedEngines, the approval mode and the
//     organization's policy). Accounts of the same provider are a pool (#2192).
//   - The order is deterministic: same-provider accounts (more headroom
//     first), then the bot's own backups (Settings, automatic recovery), then
//     the organization's default engine, then the catalog.
//   - An engine known to be at its limit for this payer is skipped, so two
//     spent engines never pass a turn back and forth.
//   - The thread's choice is not changed for good: once the reset has passed
//     (the engine's own time, else a prudent estimate), the next turn goes
//     back to the engine the thread was on.
//   - With no engine to take over, the message (or the routine) is sent
//     again once the limit resets, once.
import { readFileSync } from "node:fs";

import type { AutoPayerVia } from "../../shared/auto-model.ts";
import { runsOnNoAccount } from "../../shared/account-hold.ts";
import { AFTER_RESET_MS } from "../../shared/limit-failover.ts";
import type { ModelSelection } from "../../shared/wire.ts";
import type { ConfinedBy } from "../../shared/confined-by.ts";
import { writeFileAtomic } from "../atomic.ts";
import { classifyRoutineFailure } from "../routines/routine-recovery.ts";

// What a limit refusal means and how long the host waits: the credit
// verdict, the one error a person reads when no backup could run, and the
// retry windows. The host (limit-failover-host.ts) drives them.

/** #3552: whether the engine refused for want of credit, by the same verdict
 * the runtime error takes (classifyRoutineFailure), never a word list of its own. */
export function creditRefusal(message: string | undefined, stopReason: string | null | undefined,
  error: { resetsAt?: number; scope?: "model" } | undefined): boolean {
  if (!message) return false;
  const verdict = classifyRoutineFailure(message, {
    ...(stopReason ? { stopReason } : {}), ...(error?.resetsAt !== undefined ? { limitResetsAt: error.resetsAt } : {}),
    ...(error?.scope === "model" ? { limitScope: "model" as const } : {}),
  });
  return verdict.kind === "owner" && verdict.cause === "credits";
}

/** The one error a person reads when the backup a usage limit picked
 * cannot run for them: no sign-in card for an engine they never chose. */
export function limitBackupRefusedText(back: { from: string; to: string }): string {
  return `Limit reached on ${back.from}, and ${back.to} is not connected for you, so nothing took over. This conversation stays on ${back.from}: wait for its limit to reset, or connect another engine in Settings.`;
}

export const RETRY_BUSY_MS = 60_000;
/** A backup that refused this person is skipped this long. */
export const BACKUP_REFUSED_MS = 60 * 60_000;
/** How long a failed turn's own settling may hold its thread before the
 * backup gives up waiting (the turn.completed handler releases it). */
export const SETTLE_WAIT_MS = 10_000;
/** Auto goes on from model to model until one answers: at most this many
 * times for one message (each limited model is skipped until its reset). */
export const AUTO_MAX_RESENDS = 6;
export const SETTLE_POLL_MS = 50;

/** An engine instance with one of these keys bills each use instead of drawing on a subscription's limit. */
const PAY_PER_USE_KEYS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY", "CURSOR_API_KEY"];

/** The person's own sign-in or key (never the organization's means). */
const PERSON_OWN_VIA: ReadonlySet<AutoPayerVia> = new Set(["subscription", "owner-key", "speaker-key"]);

/** True when this candidate is the person's own account (D-20261130-040). */
export function personOwnAccount(candidate: { via?: AutoPayerVia }): boolean {
  return candidate.via !== undefined && PERSON_OWN_VIA.has(candidate.via);
}

export type LimitEngine = { instanceId: string; driverKind: string };

/** True when both engines are accounts of the same provider (same driver). */
export function sameProvider(from: LimitEngine, to: LimitEngine): boolean {
  return from.driverKind === to.driverKind;
}

/** An engine instance that bills each use (a pay-per-use key, as its access
 * or in its environment) instead of drawing on a plan's limit. Port of
 * upstream `billsEachUse`. */
export function billsEachUse(config?: { environment?: Record<string, string>; access?: string }): boolean {
  return config?.access === "api" || PAY_PER_USE_KEYS.some((key) => Boolean(config?.environment?.[key]?.trim()));
}

/** Whether `to` may take over a turn `from`'s usage limit refused. Never the
 * same engine instance. Other accounts of the same provider (subscriptions
 * or keys the payer holds) are a rotation pool (#2192): try them before
 * another provider. A pay-per-use key on the same driver stays allowed.
 * Same-instance other models are picked separately (`modelScope` on
 * pickLimitBackup) for a refusal bound only to one model (D-20261130-040). */
export function limitBackupAllowed(from: LimitEngine, to: LimitEngine, _toConfig?: { environment?: Record<string, string>; access?: string }): boolean {
  return to.instanceId !== from.instanceId;
}

/** A sign-in account retry under way: the model it moved to and the accounts
 * already tried. Here, beside the dispatch that carries it, so that
 * sign-in-account-retry.ts, which reads this module, is not read back. */
export interface AccountRetry {
  selection: ModelSelection;
  tried: string[];
}

/** What a turn ran on, noted when it was dispatched. */
export interface LimitDispatch {
  botId: string;
  engine: LimitEngine;
  selection: ModelSelection;
  /** Whose limit it draws on (autoPayerKey: "server" when solo). */
  payer: string;
  /** The limit clock this turn draws on (`server`, or `person:<id>`). A
   * shared plan's clock is `server` even when `payer` is the member. */
  scope?: string;
  /** A member spoke and the bot owner's plan pays (J4): the line says whose limit it is. */
  owner?: boolean;
  speaker?: unknown;
  trigger?: unknown;
  /** When the turn was dispatched: its failure row is written after. */
  at: number;
  /** The turn ran on a local or computer-shared model: it has no usage
   * limit, so its failure is never one (limitKindOf's `local`). */
  local?: boolean;
  /** Includes personal network servers, independently of account limits. */
  localAnswer?: true;
  /** Sagax picked this turn's model instead of the conversation's own (a
   * proactive wake's or a call's fast model, #1694): a limit that refuses it
   * is that model's or that engine's, not the conversation's. */
  detour?: true;
  accountRetry?: AccountRetry;
  /** A peer's original dispatch, eligible until it produces visible work. */
  peerRetry?: (selection: ModelSelection) => Promise<boolean>;
  peer?: true;
  peerTurnId?: string;
}

/** A turn on a model of a computer (`host::model`) is only listed under its
 * engine: that engine's limit, credits or sign-in are not its own. Nothing
 * moves it before a turn, to a backup or to another account (a hosted
 * account would spend credits on a turn aimed at a person's own machine),
 * its failure holds nothing and its reply clears nothing of that account.
 * The hold's own verdict (runsOnNoAccount), never a second one. [M-20261210-005] */
export function staysOnComputerModel(selection: Pick<ModelSelection, "model"> | undefined): boolean {
  return runsOnNoAccount(selection?.model);
}

/** An engine a turn of this speaker may run on, as the host checked it. */
export interface LimitCandidate extends LimitEngine {
  local?: true;
  localModels?: string[];
  /** The models this payer may pick on it, the default first when allowed. */
  models: string[];
  defaultModel?: string;
  /** How the payer pays on this engine (autoEnginesFor). Distinguishes the
   * person's own account from the organization's (D-20261130-040). */
  via?: AutoPayerVia;
}

/** Every engine that may run a turn of this bot when a usage limit moves it
 * (#5406, M-20261126-096): the pools pickLimitBackup picks from, read without
 * the holds, so the chat bar's usage pill sums the accounts that can serve the
 * bot and never the serving one alone. The same rule, never a second one: an
 * engine with a model this payer may pick, and never a pay-per-use engine the
 * person did not choose as a backup. Which of them is held is the limit
 * report's answer (/api/limit-resets), not this list's. */
export function limitServingPool(input: {
  preferred: ReadonlyArray<{ instanceId: string }>;
  candidates: readonly LimitCandidate[];
  config: (instanceId: string) => { environment?: Record<string, string>; access?: string } | undefined;
}): string[] {
  const chosen = new Set(input.preferred.map((entry) => entry.instanceId));
  return [...new Set(input.candidates
    .filter((candidate) => candidate.models.length > 0 && (chosen.has(candidate.instanceId) || !billsEachUse(input.config(candidate.instanceId))))
    .map((candidate) => candidate.instanceId))];
}

/** The engine that takes over, or null. Same-provider accounts first (#2192),
 * then the bot's own backups and the organization's default, then the catalog.
 * Within a pool, the person's account strategy ranks the same provider's
 * accounts (#5014), else lower plan used-percent (more headroom) wins.
 * A catalog fallthrough never picks a pay-per-use engine the person did not
 * choose as a backup (3ed90a037).
 * `modelScope`: extra-usage credits with Claude's limitScope "model"
 * (D-20261130-040). Try other models of the same account in catalog order,
 * skipping every model already refused on this message; then only the
 * person's own same-provider accounts, and those same models stay skipped
 * there (#6015). Never the organization's default or another provider: with
 * nothing left, the host shows the credit line. */
export function pickLimitBackup(input: {
  from: LimitEngine;
  preferred: ReadonlyArray<{ instanceId: string; model?: string }>;
  candidates: readonly LimitCandidate[];
  blocked: (instanceId: string) => boolean;
  config: (instanceId: string) => { environment?: Record<string, string>; access?: string } | undefined;
  /** Plan used percent 0–100 for this instance when known; null when unknown. */
  usedPercent?: (instanceId: string) => number | null;
  /** Instance ids to skip even when not blocked (empty-reply next-pool pick). */
  skip?: readonly string[];
  /** Only same-provider accounts (proactive near-limit rotation). */
  sameProviderOnly?: boolean;
  /** Keep the refused account's model on a sibling when its catalog offers it. */
  accountModel?: string;
  /** #5014: the same provider's accounts, best first, by the person's
   * account strategy (account-switch-host.ts rank): it orders them instead of
   * the headroom alone; one it leaves out (no room) comes after. */
  rank?: readonly string[];
  /** Extra-usage / model-scope refusal: next model of the same account in
   * order, then the person's own same-provider accounts only. */
  modelScope?: { refusedModel: string; alsoSkip?: readonly string[] };
}): ModelSelection | null {
  const skip = new Set(input.skip ?? []);
  const modelScopeOnly = Boolean(input.modelScope);
  /** Every model this message already met a refusal on, on whichever of the
   * person's accounts it ran (2026-12-03, #6015): the list travels with the
   * move, so a model that refused once is never tried again on the next
   * account (one wasted resend, and with three or more models the resend cap
   * could be used up before a model nobody tried yet got its turn). */
  const refusedModels = new Set<string>(
    input.modelScope ? [input.modelScope.refusedModel, ...(input.modelScope.alsoSkip ?? [])] : [],
  );
  const hasUntriedModel = (candidate: LimitCandidate) => candidate.models.some((model) => !refusedModels.has(model));
  const usable = (candidate: LimitCandidate) => !skip.has(candidate.instanceId) && !input.blocked(candidate.instanceId) &&
    limitBackupAllowed(input.from, candidate, input.config(candidate.instanceId)) && candidate.models.length > 0 &&
    (!modelScopeOnly || hasUntriedModel(candidate)) &&
    (!input.sameProviderOnly && !modelScopeOnly || sameProvider(input.from, candidate)) &&
    (!modelScopeOnly || personOwnAccount(candidate));
  /** The model to run on `candidate`. With `modelScope`, its first model this
   * message has not met yet, in its catalog order: that account's default may
   * well be one another account already refused (2026-12-03, #6015). */
  const modelOf = (candidate: LimitCandidate, wanted?: string): string => {
    if (!modelScopeOnly) return wanted && candidate.models.includes(wanted) ? wanted
      : candidate.defaultModel && candidate.models.includes(candidate.defaultModel) ? candidate.defaultModel : candidate.models[0]!;
    // Catalog order on that account too, never its default: the default may be
    // a model another account already refused (2026-12-03, #6015).
    return wanted && candidate.models.includes(wanted) && !refusedModels.has(wanted) ? wanted
      : candidate.models.find((model) => !refusedModels.has(model))!;
  };
  const selectionOf = (candidate: LimitCandidate, wanted?: string): ModelSelection =>
    ({ instanceId: candidate.instanceId, model: modelOf(candidate, wanted) });
  const headroom = (instanceId: string): number => {
    const used = input.usedPercent?.(instanceId);
    return used === null || used === undefined ? 50 : used;
  };
  const byHeadroom = (left: LimitCandidate, right: LimitCandidate) => headroom(left.instanceId) - headroom(right.instanceId);
  const ranked = (instanceId: string) => {
    const at = input.rank?.indexOf(instanceId) ?? -1;
    return at < 0 ? Infinity : at;
  };
  const byRank = (left: LimitCandidate, right: LimitCandidate) => {
    const a = ranked(left.instanceId);
    const b = ranked(right.instanceId);
    return a !== b ? (a === Infinity ? 1 : b === Infinity ? -1 : a - b) : byHeadroom(left, right);
  };
  /** Next model of the same instance, in catalog order, never a refused one.
   * Do not prefer the engine default: nothing says which model the plan
   * includes, so try each candidate once until one answers. The person's plan
   * report names the windows it tracks per model (`PlanModelUsage`), never the
   * models the plan includes, and never an order of them: the catalog order
   * stands until a provider says what its plan covers (2026-12-03, #6015). */
  const sameInstanceModel = (): ModelSelection | null => {
    if (!input.modelScope) return null;
    const own = input.candidates.find((candidate) => candidate.instanceId === input.from.instanceId);
    if (!own || skip.has(own.instanceId) || input.blocked(own.instanceId)) return null;
    const next = own.models.find((model) => !refusedModels.has(model));
    return next ? { instanceId: own.instanceId, model: next } : null;
  };
  const pickPool = (preferSame: boolean): ModelSelection | null => {
    // modelScope: preferred never jumps to another provider (org default stays out).
    for (const entry of input.preferred) {
      const candidate = input.candidates.find((engine) => engine.instanceId === entry.instanceId);
      if (candidate && usable(candidate) && (!preferSame || sameProvider(input.from, candidate))) {
        return selectionOf(candidate, entry.model ?? (preferSame ? input.accountModel : undefined));
      }
    }
    const catalog = input.candidates
      .filter((candidate) => usable(candidate) && !billsEachUse(input.config(candidate.instanceId))
        && (!preferSame || sameProvider(input.from, candidate)))
      .sort(preferSame && input.rank ? byRank : byHeadroom);
    const next = catalog[0];
    return next ? selectionOf(next, preferSame ? input.accountModel : undefined) : null;
  };
  if (input.modelScope) {
    // Same-account models in order; then the person's own same-provider
    // accounts only. No catalog fallthrough to the organization's means.
    const own = sameInstanceModel();
    if (own) return own;
    return pickPool(true);
  }
  if (input.sameProviderOnly) return pickPool(true);
  return pickPool(true) ?? pickPool(false);
}

/** A thread moved to `to` because `from`'s usage limit refused it. */
export interface LimitFailover {
  botId: string;
  threadId: string;
  from: ModelSelection;
  to: ModelSelection;
  /** When `from`'s limit resets (said or estimated). */
  resetsAt: number;
  /** `resetsAt` is Sagax's estimate: the engine named no reset (2026-11-02). */
  estimated?: true;
  /** No hold on `from`'s engine reaches `resetsAt`: the limit that moved the
   * conversation off bound only `from`'s model (Claude's limitScope "model":
   * its extra-usage credits, its family's weekly window). That engine taking
   * turns again, even answering one on another model, says nothing of
   * `from`'s own limit, which holds until `resetsAt` (2026-11-02). */
  modelOnly?: true;
  /** Models already refused on this message while moving between the
   * person's own accounts (D-20261130-040): each is tried at most once, on
   * every account, then the credit line (#6015). */
  skippedModels?: string[];
  /** Whose limit moved the thread. A row saved before this was named is the server's. */
  payer?: string;
  /** The clock that held it (`server`, or `person:<id>`), beside `payer`. */
  scope?: string;
  at: number;
}

/** Every model this message already met a refusal on, on whichever of the
 * person's own accounts it ran (2026-12-03, #6015): the failover row keeps
 * them across accounts (`skippedModels`), and the model that row moved off is
 * named too, which an Auto conversation's move never records.
 * `pickLimitBackup` skips the whole list on every account it moves to, so a
 * model refused once is never tried again on the person's next one: no wasted
 * resend, and every model nobody tried yet gets its turn before the credit
 * line. `running` is the model refused here, named by the caller as
 * `modelScope.refusedModel`. */
export function modelsRefusedOnMessage(row: LimitFailover | null | undefined, running: ModelSelection): string[] {
  if (!row) return [];
  return [...new Set([...(row.skippedModels ?? []), row.from.model].filter((model) => model !== running.model))];
}

/** Something to start again once a limit resets, when nothing could take over. */
export type LimitResume = (
  | { kind: "message"; botId: string; threadId: string; messageId: string; speaker?: unknown; trigger?: unknown }
  | { kind: "routine"; routineId: string; /** The run it takes the place of was confined. */ confined?: ConfinedBy }
) & {
  /** The engine whose reset it waits for. */
  engine: string;
  at: number;
  /** Already put off once because the thread was busy. */
  retry?: true;
  /** Whose limit it waits on. Absent on a row saved before this was named: the server's. */
  payer?: string;
  /** The clock it waits on, beside `payer`. Absent on a row saved before this was named. */
  scope?: string;
};

/** `estimated`: the engine named no reset, so `until` is Sagax's estimate
 * (a line never presents it as the engine's own time). */
interface Block { key: string; until: number; estimated?: true; scope?: string }
interface Fired { key: string; at: number }

interface Saved {
  failovers: LimitFailover[];
  blocks: Block[];
  resumes: LimitResume[];
  /** What a reset already started again: a message once, a routine at most
   * once per ROUTINE_RESUME_COOLDOWN_MS, so a balance that never comes back
   * is not retried for ever. */
  fired: Fired[];
}

/** A routine waits for a reset at most once in this window. */
export const ROUTINE_RESUME_COOLDOWN_MS = 12 * 60 * 60_000;

function resumeKey(resume: LimitResume): string {
  return resume.kind === "message" ? `message:${resume.messageId}` : `routine:${resume.routineId}`;
}

const MAX_ROWS = 500;
/** A message is sent again by the backup at most this many times (A, then B, then C). */
export const MAX_RESENDS = 3;

function load(file: string): Saved {
  const empty: Saved = { failovers: [], blocks: [], resumes: [], fired: [] };
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>;
    const failovers = Array.isArray(raw.failovers) ? raw.failovers.filter((row): row is LimitFailover =>
      typeof row?.botId === "string" && typeof row?.threadId === "string" && typeof row?.from?.instanceId === "string" &&
      typeof row?.to?.instanceId === "string" && Number.isFinite(row?.resetsAt) && Number.isFinite(row?.at)) : [];
    const blocks = Array.isArray(raw.blocks) ? raw.blocks.filter((row): row is Block => typeof row?.key === "string" && Number.isFinite(row?.until)) : [];
    const resumes = Array.isArray(raw.resumes) ? raw.resumes.filter((row): row is LimitResume => Number.isFinite(row?.at) &&
      ((row?.kind === "message" && typeof row.botId === "string" && typeof row.threadId === "string" && typeof row.messageId === "string") ||
        (row?.kind === "routine" && typeof row.routineId === "string"))) : [];
    const fired = Array.isArray(raw.fired) ? raw.fired.filter((row): row is Fired => typeof row?.key === "string" && Number.isFinite(row?.at)) : [];
    return { failovers, blocks, resumes, fired };
  } catch {
    return empty;
  }
}

/** How far a waiting failover's reset and the refusal that caused it can
 * differ and still be read as the same hold. */
const HOLD_MATCH_MS = 60_000;

export interface LimitFailoverStoreDeps {
  /** The runtime will wake this request with the results of delegated work. */
  awaitingTeammates?: (threadId: string, messageId: string) => boolean;
  /** The JSON file (DATA_DIR/limit-failovers.json); null keeps it in memory. */
  file: string | null;
  now: () => number;
  /** Delay before going back after a reset; AFTER_RESET_MS by default. */
  afterResetMs?: number;
}

/** The state: which threads are on a backup, which engines are at their
 * limit for which payer, and what waits for a reset. */
export class LimitFailoverStore {
  private readonly deps: LimitFailoverStoreDeps;
  private state: Saved;
  /** Per message: how many times a backup took it over. Memory only. */
  private readonly resends = new Map<string, number>();

  constructor(deps: LimitFailoverStoreDeps) {
    this.deps = deps;
    this.state = deps.file ? load(deps.file) : { failovers: [], blocks: [], resumes: [], fired: [] };
  }

  get afterResetMs(): number {
    return this.deps.afterResetMs ?? AFTER_RESET_MS;
  }

  /** Account deletion: every row held in this person's name. */
  forgetPerson(principalId: string): void {
    const who = principalId.trim().toLowerCase();
    const names = new Set([who, `person:${who}`]);
    const theirs = (payer: unknown) => typeof payer === "string" && names.has(payer.toLowerCase());
    const before = JSON.stringify(this.state);
    this.state.blocks = this.state.blocks.filter((row) => !names.has(row.key.split("\u0000")[0]!.toLowerCase()));
    this.state.failovers = this.state.failovers.filter((row) => !theirs(row.payer));
    this.state.resumes = this.state.resumes.filter((row) => !theirs((row as { payer?: unknown }).payer));
    if (JSON.stringify(this.state) !== before) this.save();
  }

  private static key(payer: string, instanceId: string): string {
    return `${payer}\u0000${instanceId}`;
  }

  /** This engine refuses this payer's turns until `until`. A later reset
   * wins. `estimated`: the engine named no reset and `until` is Sagax's. */
  block(payer: string, instanceId: string, until: number, estimated = false, scope?: string): void {
    const key = LimitFailoverStore.key(payer, instanceId);
    const earlier = this.state.blocks.find((row) => row.key === key);
    if (earlier && earlier.until >= until) return;
    const keptScope = scope ?? earlier?.scope;
    this.state.blocks = [...this.state.blocks.filter((row) => row.key !== key), {
      key, until, ...(estimated ? { estimated: true as const } : {}), ...(keptScope ? { scope: keptScope } : {}),
    }].slice(-MAX_ROWS);
    this.save();
  }

  /** The hold on this engine for this payer: until when, and whether that
   * time is Sagax's estimate; null while it should work. */
  holdOf(payer: string, instanceId: string): { until: number; estimated: boolean } | null {
    const until = this.blockedUntil(payer, instanceId);
    if (until === null) return null;
    const row = this.state.blocks.find((candidate) => candidate.key === LimitFailoverStore.key(payer, instanceId));
    return { until, estimated: row?.estimated === true };
  }

  /** A turn on this engine worked for this payer: its hold ends now. */
  unblock(payer: string, instanceId: string): void {
    const key = LimitFailoverStore.key(payer, instanceId);
    const kept = this.state.blocks.filter((row) => row.key !== key);
    if (kept.length === this.state.blocks.length) return;
    this.state.blocks = kept;
    this.save();
  }

  /** Until when this engine refuses this payer, or null while it should work. */
  blockedUntil(payer: string, instanceId: string): number | null {
    const now = this.deps.now();
    const row = this.state.blocks.find((candidate) => candidate.key === LimitFailoverStore.key(payer, instanceId));
    if (!row) return null;
    if (row.until <= now) {
      this.state.blocks = this.state.blocks.filter((candidate) => candidate !== row);
      this.save();
      return null;
    }
    return row.until;
  }

  /** A thread moved to `to`. A second move keeps the engine the thread
   * started on, so it still goes back there, and what its own limit was
   * (`modelOnly`), and every model already refused on this message. */
  record(failover: LimitFailover): LimitFailover {
    const earlier = this.state.failovers.find((row) => row.threadId === failover.threadId && row.botId === failover.botId);
    // The later reset wins, and with it whether that time is only Sagax's estimate.
    const later = earlier && earlier.resetsAt > failover.resetsAt ? earlier : failover;
    const { estimated: _estimated, modelOnly: _modelOnly, skippedModels: _skipped, scope: _scope, payer: _payer, ...moved } = failover;
    const skipped = [...new Set([
      ...(earlier?.skippedModels ?? []),
      ...(failover.skippedModels ?? []),
      ...(earlier ? [earlier.from.model, earlier.to.model, failover.from.model] : [failover.from.model]),
    ])];
    const withSkipped = skipped.length ? { skippedModels: skipped } : {};
    // A second move stays on the clock of the engine the thread started on.
    // The stand-in's payer and scope are a different plan, and a record that
    // names neither must not drop the clock the first move stored.
    const chain = earlier !== undefined && earlier.to.instanceId === failover.from.instanceId && earlier.to.model === failover.from.model;
    const payer = chain ? (earlier.payer ?? failover.payer) : (failover.payer ?? earlier?.payer);
    const scope = chain ? earlier.scope : failover.scope;
    const withPayer = payer ? { payer } : {};
    const withScope = scope ? { scope } : {};
    const kept = chain
      ? {
        ...moved, from: earlier.from, resetsAt: later.resetsAt, ...(later.estimated ? { estimated: true as const } : {}),
        ...(earlier.modelOnly ? { modelOnly: true as const } : {}),
        ...withSkipped, ...withPayer, ...withScope,
      } : { ...failover, ...withSkipped, ...withPayer };
    this.state.failovers = [...this.state.failovers.filter((row) => row.threadId !== failover.threadId), kept].slice(-MAX_ROWS);
    this.save();
    return kept;
  }

  failover(botId: string, threadId: string): LimitFailover | undefined {
    const row = this.state.failovers.find((candidate) => candidate.threadId === threadId && candidate.botId === botId);
    return row ? { ...row } : undefined;
  }

  /** Whether the thread is due to go back: its reset (plus the buffer) passed. */
  due(row: LimitFailover): boolean {
    return row.resetsAt + this.afterResetMs <= this.deps.now();
  }

  /** Fresh usage showed `instanceId`'s refusal over before the reset that
   * refusal named: the conversations waiting on that same reset go back at
   * their next turn, and what was scheduled for it is pulled forward,
   * instead of sitting out a window already spent. A row bound to one model
   * (`modelOnly`) is left alone: this engine answering again says nothing of
   * that model's own window. Returns how many rows were moved. */
  recoverHold(instanceId: string, heldUntil: number, payer?: string): number {
    const now = this.deps.now();
    const wait = this.afterResetMs;
    // No payer: every row, as before. A payer argument is the clock that
    // ended (`server`, or the id after `person:`). A row that stored that
    // clock beside its dispatch key matches the clock, so a shared plan
    // still finds the member's row. A row saved before it named a clock
    // matches its dispatch key, and one that named no payer is the server's.
    const clockOf = (scope: string) => scope.startsWith("person:") ? scope.slice("person:".length) : scope;
    const sameHold = (row: { payer?: string; scope?: string }) => {
      if (payer === undefined) return true;
      if (row.scope !== undefined) return clockOf(row.scope) === payer;
      return row.payer === payer || (row.payer === undefined && payer === "server");
    };
    let moved = 0;
    this.state.failovers = this.state.failovers.map((row) => {
      if (!sameHold(row) || row.from.instanceId !== instanceId || row.modelOnly || row.resetsAt <= now) return row;
      if (Math.abs(row.resetsAt - heldUntil) > HOLD_MATCH_MS) return row;
      moved++;
      // A hold releases only once its reset AND the buffer have passed (see
      // due), so the reset goes as far back as the buffer it already sat out.
      return { ...row, resetsAt: now - wait };
    });
    this.state.resumes = this.state.resumes.map((resume) => {
      if (!sameHold(resume) || resume.engine !== instanceId || resume.at <= now) return resume;
      if (Math.abs(resume.at - wait - heldUntil) > HOLD_MATCH_MS) return resume;
      // A teammate finishing can release this hold just before the runtime
      // wakes the requester. Keep its one scheduled resend for the reset in
      // case that wake hits the same limit.
      if (resume.kind === "message" && this.deps.awaitingTeammates?.(resume.threadId, resume.messageId)) return resume;
      moved++;
      return { ...resume, at: now };
    });
    // The block that named this reset would still send the next turn to the
    // backup. Clear the block on this engine whose clock matches. It stays
    // keyed by the dispatch key, so a shared clock clears that member's
    // block and another payer's block stays.
    let cleared = false;
    if (payer !== undefined) {
      const kept = this.state.blocks.filter((row) => {
        const [rowPayer, rowEngine] = row.key.split("\u0000");
        if (rowEngine !== instanceId || !sameHold({ payer: rowPayer, scope: row.scope })) return true;
        if (Math.abs(row.until - heldUntil) > HOLD_MATCH_MS) return true;
        cleared = true;
        return false;
      });
      if (cleared) this.state.blocks = kept;
    }
    if (moved || cleared) this.save();
    return moved;
  }

  forget(threadId: string): void {
    const kept = this.state.failovers.filter((row) => row.threadId !== threadId);
    if (kept.length === this.state.failovers.length) return;
    this.state.failovers = kept;
    this.save();
  }

  /** One more takeover of this message; false once it had MAX_RESENDS. */
  takeResend(messageId: string, max = MAX_RESENDS): boolean {
    const count = this.resends.get(messageId) ?? 0;
    if (count >= max) return false;
    this.resends.set(messageId, count + 1);
    if (this.resends.size > MAX_ROWS) this.resends.delete(this.resends.keys().next().value!);
    return true;
  }

  /** Start this again at `resume.at`. One per message or routine: a later
   * limit on the same one moves it, never adds another. False when a reset
   * already started it again (see Saved.fired), unless it is the one retry
   * of a resume that met a busy thread. */
  schedule(resume: LimitResume): boolean {
    const key = resumeKey(resume);
    const fired = this.state.fired.find((row) => row.key === key);
    if (!resume.retry && fired && (resume.kind === "message" || this.deps.now() - fired.at < ROUTINE_RESUME_COOLDOWN_MS)) return false;
    this.state.resumes = [...this.state.resumes.filter((row) => resumeKey(row) !== key), resume].slice(-MAX_ROWS);
    this.save();
    return true;
  }

  /** The resumes due now, removed from the list and marked as fired. */
  takeDue(): LimitResume[] {
    const now = this.deps.now();
    const due = this.state.resumes.filter((row) => row.at <= now);
    if (!due.length) return [];
    const keys = new Set(due.map(resumeKey));
    this.state.resumes = this.state.resumes.filter((row) => row.at > now);
    this.state.fired = [...this.state.fired.filter((row) => !keys.has(row.key)), ...[...keys].map((key) => ({ key, at: now }))].slice(-MAX_ROWS);
    this.save();
    return due;
  }

  /** The earliest resume, for the timer. */
  nextResumeAt(): number | null {
    return this.state.resumes.reduce<number | null>((earliest, row) => earliest === null || row.at < earliest ? row.at : earliest, null);
  }

  resumes(): LimitResume[] {
    return this.state.resumes.map((row) => ({ ...row }));
  }

  private save(): void {
    if (!this.deps.file) return;
    try {
      writeFileAtomic(this.deps.file, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    } catch (error) {
      console.error(`limit failovers: could not save: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
