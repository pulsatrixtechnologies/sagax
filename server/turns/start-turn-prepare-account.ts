// @ts-nocheck
// #1388 wave 4 step 3: startTurn prepare leaf, account remap (#2106, #6405).
// Never imports server/index.ts. Extracted from start-turn-prepare-validate.ts
// so the prepare validator stays under the function size guard (#1383).
import type { StartTurnHost } from "./start-turn-types.ts";
import type { TurnState } from "./start-turn-state.ts";
import { accountsOpenTo, resolveModelAccount } from "../models/resolve-model-account.ts";
import { accountOwnerOf } from "../engines/account-owner.ts";
import { activeEngineRefusal, signedOutHeld } from "../engines/engine-refusals.ts";
import { pluginKey, pluginsNamedIn } from "../../shared/model-account-pool.ts";
import { runsOnNoAccount } from "../../shared/account-hold.ts";

export function createAccountRemapStartTurn(host: StartTurnHost) {
  const {
    IDENTITY,
    cfg,
    effectiveBotOwner,
    peerOwnerPrincipal,
    registry,
    resolveTurnSpeaker,
    speakerPayerMode,
    turnPayer,
  } = host;
  // #2106: several subscription accounts of one provider offering the same
  // model collapse in the picker; at turn time pick the account that can
  // run it (credits from engine-refusals / managed MCP plugins when known).
  // A sign-in retry already chose the account for this attempt. A model of a
  // computer runs on no account of its engine: it stays [M-20261210-005].
  return async function remapTurnAccount(state: TurnState): Promise<void> {
    if (state.opts?.accountRetry || runsOnNoAccount(state.bot.modelSelection?.model)) return;
    const selection = state.bot.modelSelection;
    const home = registry.get(selection.instanceId);
    if (!home || registry.access(selection.instanceId) === "api") return;
    const now = Date.now();
    const creditOf = (instanceId: string) => {
      const refusal = activeEngineRefusal(instanceId, undefined, now);
      if (!refusal) return "unknown";
      if (refusal.cause === "credits") return "out";
      if (refusal.cause === "usage_limit") return "rate_limited";
      return "unknown";
    };
    // M-20261119-015: only the organization's accounts and the payer's own.
    // The payer is engine-credentials.ts turnPayer, the one resolveEngineAccess
    // judges the account with (orgEngineInput): the owner when the owner pays
    // for the people who write to the bot, a routine's bot owner, a peer hop's.
    const switchSpeaker = IDENTITY.kind === "perspicax" ? resolveTurnSpeaker({
      speaker: state.opts?.speaker,
      sender: state.opts?.sender ?? (state.opts?.editedMessageId ? undefined : state.opts?.userMessage?.sender),
      peerAsk: state.opts?.peerAsk ?? (state.opts?.editedMessageId ? undefined : state.opts?.userMessage?.peerAsk),
      trigger: state.opts?.trigger,
      automationSource: state.opts?.automationSource
    }) : undefined;
    const person = switchSpeaker ? turnPayer({
      speaker: switchSpeaker,
      owner: { principalId: effectiveBotOwner(state.bot) ?? "" },
      peerOwnerPrincipalId: peerOwnerPrincipal(switchSpeaker),
      payerMode: speakerPayerMode(state.bot, switchSpeaker),
    }).principalId : null;
    const ownerOf = (instanceId: string) => IDENTITY.kind === "perspicax" ? accountOwnerOf(cfg.instances, instanceId) : undefined;
    // registry.access is the driver's access. An instance of that driver can
    // still bill each use (its own access "api"): it is not another sign-in
    // of the same provider (#6405).
    const configured = host.providerConfigs?.() ?? {};
    const billsEachUse = (instanceId: string) => {
      const row = configured[instanceId];
      return row?.access === "api" || row?.config?.requireApiKey === true;
    };
    const siblings = registry.instances()
      .filter((inst: any) => inst.driverKind === home.driverKind && registry.access(inst.instanceId) !== "api"
        && !billsEachUse(inst.instanceId));
    const accounts = accountsOpenTo(siblings, ownerOf, person, selection.instanceId)
      .map((inst: any) => ({
        instanceId: inst.instanceId,
        models: (inst.models?.options ?? []).map((option: { id: string }) => option.id),
        credit: creditOf(inst.instanceId),
        // the managed MCP plugins this account holds (claude.ai connectors)
        managedPlugins: ((host.accountManagedPlugins?.(inst.instanceId) ?? []) as string[]).map(pluginKey),
      }));
    // the plugins the person's words name, among those the accounts hold
    const neededPlugins = pluginsNamedIn(state.text ?? "", accounts.flatMap((account: any) => account.managedPlugins));
    // #6405, D-20261205-020: a sign-in refusal is remembered (engine-refusals)
    // and skipped until the account is signed in again. The next message
    // starts on another account of the same provider. The automatic
    // switching switch cuts that move too (D-20261206-037). A routine or a
    // hop keeps the engine it was given; an account retry already chose.
    const switchingOn = process.env.SAGAX_LIMIT_FAILOVER?.trim() !== "0";
    const personTurn = !state.opts?.automationSource && !state.opts?.commsDepth;
    const skip: string[] = [];
    if (switchingOn && personTurn && host.routineEngineForBot) {
      const holdSpeaker = switchSpeaker ?? { origin: "person" };
      for (const inst of siblings) {
        // One account's facts failing leaves that account in the pool.
        // The turn still starts; a held sign-out is the only reason to skip.
        let facts: { engine?: string; account?: string; signedIn?: boolean } | undefined;
        try { facts = host.routineEngineForBot(state.bot, holdSpeaker, inst.instanceId); } catch { facts = undefined; }
        if (facts?.engine && signedOutHeld(facts.engine, facts.account, now, facts.signedIn === false)) skip.push(inst.instanceId);
      }
    }
    let remapped = resolveModelAccount({ selection, accounts, neededPlugins, ...(skip.length ? { skip } : {}) });
    // A catalog that has not listed models yet still leaves the held
    // account: the other account of the same provider takes the turn.
    if (skip.includes(selection.instanceId) && remapped.instanceId === selection.instanceId) {
      const other = accounts.find((account: any) => account.instanceId !== selection.instanceId && !skip.includes(account.instanceId)
        && (account.models.length === 0 || account.models.includes(selection.model)));
      if (other) remapped = { ...selection, instanceId: other.instanceId };
    }
    if (remapped.instanceId !== selection.instanceId) {
      state.bot = { ...state.bot, modelSelection: remapped };
    }
  };
}