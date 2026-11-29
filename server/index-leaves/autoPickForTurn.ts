// @ts-nocheck
/** autoPickForTurn (#1388). Pure move from server/index.ts. */
import { pickOrchestrationModel, pickWorkerModel } from "../models/model-auto.ts";
import { heavyWorthy, modesAtLimit, pickModeModel, resolveModes } from "../models/model-mode.ts";
import { isForcedModelMode, type ModeResolution, type ModelMode } from "../../shared/model-mode.ts";
import { effortAcceptedByEngine } from "../../shared/ultracode-effort.ts";
import { statSync } from "node:fs";
export type Host = Record<string, any>;

export function createAutoPickForTurn(getHost: () => Host): any {
function autoPickForTurn(input: {
  bot: BotRecord;
  threadId: string;
  speaker: TurnSpeaker;
  role: "orchestration" | "worker" | "continue";
  /** A continuation with no usable earlier pick: what kind of turn it is. */
  fallback?: "orchestration" | "worker";
  /** A guest drives this turn on a Cloud home. */
  guestConfined?: boolean;
  text: string;
  skip?: readonly AutoChainEntry[];
  /** #4900: the preview also says what each composer mode would run. */
  withModes?: boolean;
}): { pick: AutoPick; payer: string; modes?: Record<ModelMode, ModeResolution> } | null {
  const host = getHost();
  const { attachmentsInText, autoRefusalsFor } = host;
  const { bot } = input;
  if (bot.modelSelection.auto !== true) return null;
  const payer = host.autoPayerKey(bot, input.speaker);
  const skip = [...autoRefusalsFor(payer), ...(input.skip ?? [])];
  const offered = host.autoEnginesFor(bot, input.speaker, input.guestConfined === true);
  // An engine at its usage limit for this payer waits for the reset
  // (server/usage/limit-failover-host.ts): one a refusal holds, and one whose
  // 5-hour or weekly window the payer's usage report shows used up
  // (M-20261126-101: Auto and every mode take the next model they can be
  // served now; each account on its own, so a model stays while one of its
  // accounts has room). With nothing else left, the turn keeps its list and
  // the limit says when; the menu's preview then names no model, only when
  // the first account is expected back (modesAtLimit).
  const limited = host.limitFailover.autoExcluded(payer, offered, "report");
  const open = offered.filter((engine) => !limited.has(engine.instanceId));
  const engines = open.length ? open : offered;
  const allLimited = offered.length > 0 && open.length === 0;
  // M-20261129-006 / D-20261126-018: autoEnginesFor keeps the bot's own
  // engine when the organization hid it (already on). Forced modes and the
  // menu's preview must never treat that engine as a new choice: picking it
  // surfaced ORG_ENGINE_HIDDEN (#5417 / #5351) instead of answering. A mode
  // only runs what is offered now (not hidden, with a usable account; the
  // account filter is autoEnginesFor's). Plain Auto may still continue on the
  // hidden base below.
  const modeEngines = engines.filter((engine) => !host.orgEngineHidden?.(engine.instanceId));
  // #4329 lot 5: the engines the owner chose to run with come right after the bot's own
  const request = { base: bot.modelSelection, engines, catalog: host.autoCatalogLookup, skip, ...(host.autoHarnessesFor ? { harness: host.autoHarnessesFor(bot) } : {}), ...(host.autoModeModelsFor ? { modeModels: host.autoModeModelsFor(bot) } : {}) };
  const modeRequest = { ...request, engines: modeEngines };
  // #5014: among the accounts of the picked model's provider that offer it,
  // the person's account strategy says which one runs it (its chain follows)
  const onAccount = (pick: AutoPick, pool: typeof engines = engines): AutoPick => {
    const account = host.autoAccountFor?.({ botId: bot.id, threadId: input.threadId, payer, selection: pick.selection, engines: pool });
    if (!account) return pick;
    // a mode never lands on a hidden account the strategy might still name
    if (pool !== engines && host.orgEngineHidden?.(account.instanceId)) return pick;
    if (account.instanceId === pick.selection.instanceId) return { ...pick, account };
    const to = account.instanceId;
    const from = pick.selection;
    const moved = pick.chain.findIndex((entry) => entry.instanceId === from.instanceId && entry.model === from.model);
    return {
      ...pick,
      account,
      selection: { ...from, instanceId: to },
      chain: moved < 0 ? [{ instanceId: to, model: from.model }, ...pick.chain] : pick.chain.map((entry, index) => index === moved ? { ...entry, instanceId: to } : entry),
    };
  };
  // D-20261126-017: under Auto the person's choice always holds. The Effort level she clicked is used on
  // every turn, whatever model and engine Auto takes for it (a turn Auto hands to Heavy included), wherever
  // that engine takes the level. Fast, Expert and Heavy chosen by the person keep setting their own.
  const held = (pick: AutoPick): AutoPick => {
    const level = bot.modelSelection.effort;
    if (!level || isForcedModelMode(bot.modelSelection.mode)) return pick;
    const engine = engines.find((candidate) => candidate.instanceId === pick.selection.instanceId);
    return engine?.effortLevels && effortAcceptedByEngine(level, engine.effortLevels) ? { ...pick, selection: { ...pick.selection, effort: level } } : pick;
  };
  if (input.role === "continue") {
    const record = host.store.taskByThread(bot.id, input.threadId)?.autoModel;
    if (record && host.autoRecordUsable(record, engines, skip)) {
      const engine = engines.find((candidate) => candidate.instanceId === record.instanceId)!;
      const selection: ModelSelection = { instanceId: record.instanceId, model: record.model };
      if (record.instanceId === bot.modelSelection.instanceId && bot.modelSelection.effort && engine.effortLevels && host.effortAcceptedByEngine(bot.modelSelection.effort, engine.effortLevels)) {
        selection.effort = bot.modelSelection.effort;
      }
      return {
        payer,
        pick: held({
          role: record.role, selection, engineLabel: record.engineLabel, modelLabel: record.modelLabel, tier: record.tier,
          ...(record.taskClass ? { taskClass: record.taskClass } : {}), reason: record.reason,
          ...(record.via ? { via: record.via } : {}), ...(record.fromEngineLabel ? { fromEngineLabel: record.fromEngineLabel } : {}),
          chain: [{ instanceId: record.instanceId, model: record.model }, { instanceId: bot.modelSelection.instanceId, model: bot.modelSelection.model }]
        })
      };
    }
  }
  if (input.role === "worker" || (input.role === "continue" && input.fallback === "worker")) {
    const role = [bot.title, bot.soul?.slice(0, 2_000)].filter(Boolean).join("\n");
    const parsed = attachmentsInText(input.text);
    const attachments = parsed.attachments.map((item) => {
      let bytes: number | undefined;
      try { bytes = item.path ? statSync(item.path).size : undefined; } catch { bytes = undefined; }
      return { kind: item.kind, ...(item.name ? { name: item.name } : {}), ...(bytes !== undefined ? { bytes } : {}) };
    });
    return { payer, pick: onAccount(pickWorkerModel({ ...request, task: { text: parsed.text, attachments, ...(role ? { role } : {}) } })) };
  }
  // #4900, #5088: the person chose Fast, Expert or Heavy in the composer: the
  // mode's rule picks among the engines they can use (never a pinned model's
  // own engine rule: a call turn takes the pick as a typed turn does, #4888).
  // With nothing usable for the mode the bot's Auto reads the request as before.
  // M-20261129-006: modes resolve and pick only on modeEngines (never a hidden provider).
  const modes = input.withModes ? { modes: allLimited ? modesAtLimit(resolveModes(modeRequest), host.limitFailover.limitedUntil(payer, offered)) : resolveModes(modeRequest) } : {};
  // D-20261126-005: Build is no mode (shared/model-mode.ts); a selection that
  // still names it is no forced mode, so the turn runs as Auto (the request is read)
  if (isForcedModelMode(bot.modelSelection.mode)) {
    const picked = pickModeModel(modeRequest, bot.modelSelection.mode);
    if (picked) return { payer, pick: onAccount(picked, modeEngines), ...modes };
  }
  // D-20261119-086: plain Auto takes Heavy on a big or risky request (the
  // team's row says so in one line); the bot's choice stays Auto
  const why = input.role === "orchestration" ? heavyWorthy(input.text) : null;
  if (why) {
    const heavy = pickModeModel(modeRequest, "heavy");
    if (heavy?.team?.length) return { payer, pick: held(onAccount({ ...heavy, autoHeavy: why }, modeEngines)), ...modes };
  }
  const quick = host.parsedQuickTask(input.text);
  return { payer, pick: held(onAccount(pickOrchestrationModel(request, quick))), ...modes };

}
  return autoPickForTurn;
}
