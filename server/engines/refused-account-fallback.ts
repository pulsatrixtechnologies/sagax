// [D-20261207-080] A routine, a webhook or a wake has nobody to pick another
// model. When the selected account is refused, this turn runs on the bot's
// own fallback (botRecoveryBackups). The owner is told once, with the account
// card that already exists (engine-sign-in:<account>), never a new notice and
// never a banner over the chat. A usage limit is not one of these. An
// organization account stays on that account. No fallback: today's outcome,
// and the same card.
import { accountHoldKind, accountHoldsFrom, holdForModel, runsOnNoAccount, type AccountHoldKind } from "../../shared/account-hold.ts";
import { refusalIsTheirs } from "../agent-model-health.ts";
import { resolveTurnSpeaker, type TurnSpeaker } from "./engine-access.ts";
import { activeEngineRefusals, type EngineRefusal } from "./engine-refusals.ts";
import { isComputerModel } from "../../shared/model-provider.ts";

type Refusal = Pick<EngineRefusal, "engine" | "cause">;

export interface AccountChoice {
  instanceId: string;
  model: string;
}

export interface RefusedAccountMove {
  /** The refused account. The existing card key is engine-sign-in:<id>. */
  engineId: string;
  kind: AccountHoldKind;
  /** Credits keeps the credit card. Every other hold uses the reconnect card. */
  cause: "signed_out" | "credits";
  /** First fallback that is not itself refused. Absent: the bot has none. */
  selection?: AccountChoice;
}

/** What this unattended turn should do. Null: leave the turn as it is. */
export function moveUnattendedRefusedAccount(input: {
  unattended: boolean;
  selection: AccountChoice;
  backups: readonly AccountChoice[];
  excluded: ReadonlyArray<{ instanceId: string; model?: string; reason: string }>;
  refusals: readonly Refusal[];
  stillOffered?: ReadonlySet<string>;
  alreadyMoved?: boolean;
  /** An organization account never runs on the owner's own account. */
  orgAccount?: boolean;
  /** [D-20261210-016] The model this work asked for, and whether an engine
   * lists it under the picker's rules (keptModelOn): kept on the fallback. */
  keepModel?: string;
  offers?: (instanceId: string, model: string) => boolean;
}): RefusedAccountMove | null {
  if (!input.unattended || input.alreadyMoved || input.orgAccount) return null;
  const holds = accountHoldsFrom({
    excluded: input.excluded,
    refusals: input.refusals,
    stillOffered: input.stillOffered,
  });
  const hold = holdForModel(holds, input.selection.instanceId, input.selection.model);
  if (!hold) return null;
  const selection = input.backups.find((candidate) => {
    if (candidate.instanceId === input.selection.instanceId && candidate.model === input.selection.model) return false;
    // An account-wide hold covers every model of that account, except a
    // model on a computer, which runs on no account (holdForModel).
    return holdForModel(holds, candidate.instanceId, candidate.model) === null;
  });
  const kept = selection && input.keepModel && input.offers?.(selection.instanceId, input.keepModel)
    && holdForModel(holds, selection.instanceId, input.keepModel) === null ? input.keepModel : undefined;
  return {
    engineId: hold.instanceId,
    kind: hold.kind,
    cause: hold.kind === "credits" ? "credits" : "signed_out",
    ...(selection ? { selection: { instanceId: selection.instanceId, model: kept ?? selection.model } } : {}),
  };
}

/** A routine alert that repeats the account card. A usage limit does not. */
export function accountCardCoversRoutineAlert(detail: string | undefined): boolean {
  if (!detail) return false;
  if (accountHoldKind(detail)) return true;
  return /\bsigned out\b|\bsign-in has expired\b|\bneeds reconnecting\b|\bout of credit\b/i.test(detail);
}

interface TurnLike {
  warmOnly?: boolean;
  person?: string;
  threadId: string;
  text?: string;
  instanceId?: string;
  instance?: { displayName?: string };
  bot: { id: string; threadId?: string; modelSelection: AccountChoice & Record<string, unknown> };
  speaker?: TurnSpeaker;
  opts?: Record<string, unknown> & Parameters<typeof resolveTurnSpeaker>[0] & {
    userMessage?: Pick<Parameters<typeof resolveTurnSpeaker>[0], "sender" | "peerAsk">;
    refusedAccountMoved?: boolean;
    refusedAccountSelection?: AccountChoice;
  };
  userMessage?: unknown;
  dispatchClaimId?: string;
  startTurn?: (botId: string, text: string, opts: Record<string, unknown>) => Promise<unknown>;
}

type HostBag = Record<string, any>;

/** A hidden engine is out of new choices. The bot's own engine stays. */
export function recoveryEngineAllowed(
  host: HostBag, bot: TurnLike["bot"], speaker: TurnSpeaker, candidateId: string, currentId?: string,
): boolean {
  const instance = host.registry.get(candidateId);
  return Boolean(instance?.enabled && !host.orgEngineTurnRefusal(bot, instance, speaker)
    && (candidateId === currentId || candidateId === bot.modelSelection.instanceId || !host.orgEngineHidden(candidateId)));
}

function rememberSwitch(state: TurnLike, host: HostBag, requested: AccountChoice, next: AccountChoice): void {
  host.turnModelSwitches?.set?.(state.threadId, {
    botId: state.bot.id, requested, actual: next, ...(state.person ? { principalId: state.person } : {}),
  });
}

/** [D-20261210-016] Only the routine run's own model. A wake, a webhook with no
 * routine, or a routine with no model of its own leaves the bot's backup model. */
function askedModel(state: TurnLike, host: HostBag): string | undefined {
  const run = host.activeRoutineRunForThread?.(state.threadId);
  const own = run?.botId === state.bot.id && typeof run.model === "string" ? run.model.trim() : "";
  return own || undefined;
}

/** The engine lists this exact id, the model is on for the bot's owner (the
 * switches modelOn reads, through modelSwitchRefusal) and the hosted list lets
 * it run, as in the picker. A model on a computer is never a fallback's. */
function keptModelOn(state: TurnLike, host: HostBag, instanceId: string, model: string): boolean {
  const option = host.registry.get(instanceId)?.models?.options?.find((row: { id: string }) => row.id === model);
  if (!option || isComputerModel(option) || host.modelSwitchRefusal?.(instanceId, model, host.effectiveBotOwner?.(state.bot))) return false;
  return !host.hostedModels || host.hostedModels.allows({ instanceId, model }) === true;
}

/** Recorded refusals for this payer, the bot's enabled fallbacks, and the engines still offered. */
function picture(state: TurnLike, host: HostBag): {
  excluded: Array<{ instanceId: string; model?: string; reason: string }>;
  backups: AccountChoice[];
  refusals: Refusal[];
  offered: Set<string>;
} {
  const opts = state.opts;
  const message = opts?.editedMessageId ? undefined : opts?.userMessage;
  const speaker = state.speaker ?? resolveTurnSpeaker({
    speaker: opts?.speaker, sender: opts?.sender ?? message?.sender, peerAsk: opts?.peerAsk ?? message?.peerAsk,
    trigger: opts?.trigger, automationSource: opts?.automationSource,
  });
  const payer = host.autoPayerKey?.(state.bot, speaker) ?? host.effectiveBotOwner?.(state.bot) ?? "";
  const excluded = (host.autoRefusalsFor?.(payer) ?? []).map((row: AccountChoice) => ({
    instanceId: row.instanceId, model: row.model, reason: "refused",
  }));
  const backups = ((host.botRecoveryBackups?.(state.bot, host.cfg) ?? []) as AccountChoice[])
    .filter((choice) => recoveryEngineAllowed(host, state.bot, speaker, choice.instanceId, state.instanceId));
  const ids = new Set<string>([state.bot.modelSelection?.instanceId, state.instanceId, ...backups.map((choice) => choice.instanceId)].filter((id): id is string => Boolean(id)));
  const now = Date.now();
  const refusals = [...ids].flatMap((id) => {
    const rows = activeEngineRefusals(id, now);
    if (rows.length === 0) return rows;
    const paidByPerson = host.personPaysEngine(payer, id);
    return rows.filter((row) => refusalIsTheirs(row.account, payer, paidByPerson));
  });
  const offered = new Set<string>(
    (host.registry?.instances?.() ?? [])
      .filter((engine: { enabled?: boolean }) => engine.enabled !== false)
      .map((engine: { instanceId: string }) => engine.instanceId),
  );
  return { excluded, backups, refusals, offered };
}

/** Before the turn starts: a known refused account moves this unattended
 * turn onto the bot's fallback. The stored model is left as it is. No
 * fallback: the turn still starts, and the failure path raises the card. */
export function noteRefusedAccountTurn(state: TurnLike, host: HostBag): void {
  const opts = state.opts;
  if (!opts?.automationSource || state.warmOnly || opts.accountRetry || opts.peerLimitBackup) return;
  if (opts.refusedAccountSelection) {
    const requested = state.bot.modelSelection;
    const next = { ...requested, instanceId: opts.refusedAccountSelection.instanceId, model: opts.refusedAccountSelection.model };
    state.bot = { ...state.bot, modelSelection: next };
    rememberSwitch(state, host, requested, next);
    return;
  }
  if (opts.refusedAccountMoved || host.refusedAccountOrgBound?.(state.bot)) return;
  const selection = state.bot.modelSelection;
  const seen = picture(state, host);
  const move = moveUnattendedRefusedAccount({
    unattended: true, selection, backups: seen.backups, excluded: seen.excluded, refusals: seen.refusals, stillOffered: seen.offered,
    keepModel: askedModel(state, host), offers: (id, model) => keptModelOn(state, host, id, model),
  });
  if (!move?.selection) return;
  const next = { ...selection, instanceId: move.selection.instanceId, model: move.selection.model };
  state.bot = { ...state.bot, modelSelection: next };
  state.opts = { ...opts, refusedAccountMoved: true };
  rememberSwitch(state, host, selection, next);
  const backupEngine = host.registry.get(move.selection.instanceId);
  const refusedEngine = host.registry.get(move.engineId);
  host.raiseEngineFallback?.(
    state.bot,
    host.botMainThread?.(state.bot.id) ?? state.bot.threadId,
    { engine: move.engineId, name: refusedEngine ? host.engineDisplayName(refusedEngine) : move.engineId },
    backupEngine ? host.engineDisplayName(backupEngine) : "",
    move.cause,
  );
}

function kindOf(message: string, authRefused: boolean): AccountHoldKind | null {
  return accountHoldKind(message) ?? (authRefused ? "disconnected" : null);
}

/** A start that the account refused: tell the owner once, and when the bot
 * has a fallback, run this turn on it once. Returns true when that retry
 * owns the outcome. No fallback: false, and today's wait or failure stands. */
export async function noteRefusedAccountFailure(
  state: TurnLike,
  host: HostBag,
  message: string,
  flags: { canRetry: boolean; authRefused: boolean },
): Promise<boolean> {
  // [M-20261210-005] a model of a computer used no account: no account card, no move
  if (!state.opts?.automationSource || state.warmOnly || !state.instanceId || runsOnNoAccount(state.bot.modelSelection?.model)) return false;
  const kind = kindOf(message, flags.authRefused);
  if (!kind || host.refusedAccountOrgBound?.(state.bot)) return false;
  const cause = kind === "credits" ? "credits" : "signed_out";
  const seen = picture(state, host);
  seen.refusals.push({ engine: state.instanceId, cause });
  const move = state.opts.refusedAccountMoved ? null : moveUnattendedRefusedAccount({
    unattended: true,
    selection: { instanceId: state.instanceId, model: state.bot.modelSelection?.model ?? "" },
    backups: seen.backups,
    excluded: seen.excluded,
    refusals: seen.refusals,
    stillOffered: seen.offered,
    keepModel: askedModel(state, host),
    offers: (id, model) => keptModelOn(state, host, id, model),
  });
  const backup = move?.selection;
  const backupEngine = backup ? host.registry.get(backup.instanceId) : undefined;
  host.raiseEngineFallback?.(
    state.bot,
    host.botMainThread?.(state.bot.id) ?? state.bot.threadId,
    { engine: state.instanceId, name: state.instance ? host.engineDisplayName?.(state.instance) ?? state.instanceId : state.instanceId },
    backupEngine ? host.engineDisplayName(backupEngine) : "",
    cause,
  );
  if (!backup || !flags.canRetry || !state.startTurn || state.opts.refusedAccountMoved) return false;
  host.store?.setTaskActivity?.(state.bot.id, state.threadId, "idle");
  host.directTurnBots?.delete?.(state.threadId);
  try {
    await state.startTurn(state.bot.id, state.text ?? "", {
      ...state.opts,
      threadId: state.threadId,
      userMessage: state.userMessage,
      editedMessageId: undefined,
      refusedAccountSelection: { instanceId: backup.instanceId, model: backup.model },
      refusedAccountMoved: true,
    });
    host.directFollowupSettlers?.delete?.(state.dispatchClaimId);
    host.directCoordinationSettlers?.delete?.(state.dispatchClaimId);
    host.coordinator?.dropTurn?.(state.dispatchClaimId, "Retried on the bot fallback");
    return true;
  } catch {
    return false;
  }
}
