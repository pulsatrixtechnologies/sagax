// @ts-nocheck
/** autoPickForTurn (#1388). Pure move from server/index.ts. */
import { modeEnginesNow } from "./modeEnginesNow.ts";
import { autoReadsPictures, pickOrchestrationModel, pickPhotoModel, pickWorkerModel } from "../models/model-auto.ts";
import { botPictureAnswers, ownerPictureEngine, pictureEngineOf, roomMemberReadsPictures, type PictureSource } from "../models/picture-engines.ts";
import { modelOn } from "../../shared/offered-models.ts";
import { autoRows, autoUnranked } from "./autoEnginesFor.ts";
import { heavyWorthy, modesAtLimit, pickModeModel, resolveModes } from "../models/model-mode.ts";
import { isForcedModelMode, type ModeResolution, type ModelMode } from "../../shared/model-mode.ts";
import { effortAcceptedByEngine } from "../../shared/ultracode-effort.ts";
import { statSync } from "node:fs";
export type Host = Record<string, any>;

/** A bot's owner as the owner's model list is keyed (instanceModelsForViewer),
 * the same form the save checks a model under (checkedModelSelection). */
function pictureOwner(host: Host, bot: Host): string | null {
  return String(host.effectiveBotOwner?.(bot) ?? "").trim().toLowerCase() || null;
}

/** What the server's picture answers read (server/models/picture-engines.ts):
 * its engines, the catalogue, each bot's owner and the model list that owner
 * is authorized to see, and under Auto the turn's own chain on the rows that
 * turn may take on the bot's engine (autoRows, autoReadsPictures). */
function pictureSource(host: Host, ownerList: (engine: Host, person: string | null) => unknown = (engine, person) => host.instanceModelsForViewer(engine, person)): PictureSource {
  return {
    registry: host.registry,
    ...(typeof host.autoCatalogLookup === "function" ? { catalog: host.autoCatalogLookup } : {}),
    ownerOf: (bot) => pictureOwner(host, bot),
    ...(typeof host.instanceModelsForViewer === "function" ? { ownerModels: (engine, person) => ownerList(engine, person) } : {}),
    autoReads: (bot) => {
      const instanceId = bot.modelSelection.instanceId;
      const known = instanceId ? host.registry.get(instanceId) : undefined;
      const seen = pictureEngineOf(host.registry, instanceId);
      if (!known || !seen) return false;
      // no catalogue to rank with: no answer, the rows decide (mainModelReadsPictures)
      if (typeof host.autoCatalogLookup !== "function") return undefined;
      // an engine that has listed no model yet has no row: the engine's answer stands for the bot's own model
      const instance = { instanceId, driverKind: known.driverKind, models: { default: known.models?.default ?? "", options: known.models?.options ?? [] } };
      // the bot's own engine as its turn lists it: the rows Auto may pick, and the rest for the bot's own model
      const switches = host.modelSwitchesFor?.(host.effectiveBotOwner?.(bot));
      const unranked = autoUnranked(host, instance, switches);
      const engine = { instanceId, driverKind: instance.driverKind, displayName: instanceId, models: { default: instance.models.default, options: autoRows(host, instance, switches) },
        ...(unranked.length ? { unranked } : {}), ...(seen.images ? { images: true } : {}) };
      return autoReadsPictures({ base: bot.modelSelection, engines: [engine], catalog: host.autoCatalogLookup });
    },
  };
}

/** The turn's engines, with the row of the bot's photo model read from its
 * owner's own list when the engine's list does not hold it (a model of the
 * owner's computer, a row of their model server): the list the save checked
 * it against and the published answer reads. The engine is already allowed
 * for this turn (autoEnginesFor); the owner's switches and the workspace's
 * assignment still apply to the row. */
function withOwnerPhotoRow(host: Host, bot: Host, engines: Host[]): Host[] {
  const wanted = bot.imageModelSelection;
  if (!wanted || typeof host.instanceModelsForViewer !== "function") return engines;
  return engines.map((engine) => {
    if (engine.instanceId !== wanted.instanceId) return engine;
    if (engine.models.options.some((option) => option.id === wanted.model) || engine.unranked?.some((option) => option.id === wanted.model)) return engine;
    const instance = host.registry.get(engine.instanceId);
    const row = instance ? host.instanceModelsForViewer(instance, pictureOwner(host, bot))?.options?.find((option) => option.id === wanted.model) : undefined;
    if (!row || !modelOn(host.modelSwitchesFor?.(host.effectiveBotOwner?.(bot)), engine.instanceId, row.id)) return engine;
    if (host.hostedModels && !host.hostedModels.allows({ instanceId: engine.instanceId, model: row.id })) return engine;
    const kept = { id: row.id, label: row.label || row.id, ...(row.local ? { local: true as const } : {}), ...(row.images === true || row.images === false ? { images: row.images } : {}) };
    return { ...engine, unranked: [...(engine.unranked ?? []), kept] };
  });
}

export function createAutoPickForTurn(getHost: () => Host): any {
// One read of an owner's list per engine serves every thread wired in the
// same synchronous run (a frame of bots): it is forgotten as soon as that
// run ends, so nothing is ever held across a change.
let ownerLists: Map<string, unknown> | null = null;
const ownerList = (engine: Host, person: string | null) => {
  const host = getHost();
  if (typeof engine?.instanceId !== "string") return host.instanceModelsForViewer(engine, person);
  if (!ownerLists) {
    ownerLists = new Map();
    queueMicrotask(() => { ownerLists = null; });
  }
  const key = `${person ?? ""}\n${engine.instanceId}`;
  if (!ownerLists.has(key)) ownerLists.set(key, host.instanceModelsForViewer(engine, person));
  return ownerLists.get(key);
};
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
  /** A continuation of a live call: the pick the call holds, not the thread's last. */
  held?: AutoModelRecord;
  /** How many pictures the message this turn answers carries. */
  photos?: number;
}): { pick: AutoPick; payer: string; modes?: Record<ModelMode, ModeResolution> } | null {
  const host = getHost();
  const { attachmentsInText } = host;
  const { bot } = input;
  if (bot.modelSelection.auto !== true) return null;
  // An engine at its usage limit for this payer waits for the reset, a hidden provider is never a
  // mode's new choice, plain Auto may still continue on the hidden base: see modeEnginesNow
  // (M-20261126-101, M-20261129-006, D-20261126-018). With every engine at its limit, the turn keeps
  // its list and the limit says when (the menu's preview names no model: modesAtLimit).
  const { payer, refused, offered, engines, allLimited, modeEngines } = modeEnginesNow(host, bot, input.speaker, input.guestConfined === true);
  const skip = [...refused, ...(input.skip ?? [])];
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
    const record = input.held ?? host.store.taskByThread(bot.id, input.threadId)?.autoModel;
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
  const worker = input.role === "worker" || (input.role === "continue" && input.fallback === "worker");
  // A message that carries pictures runs on the bot's photo model, the
  // owner's own choice: before a mode, Heavy or the words decide. Auto's
  // effort still holds when that engine accepts it.
  if (input.photos && bot.imageModelSelection) {
    const photo = pickPhotoModel({ ...request, engines: withOwnerPhotoRow(host, bot, engines), photos: bot.imageModelSelection }, worker ? "worker" : "orchestration");
    if (photo) return { payer, pick: held(photo) };
  }
  if (worker) {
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
/** A bot on a model its owner picked (no Auto): the photo model for a turn
 * whose message carries pictures, as a detour of that turn only (the
 * conversation keeps its model, like a wake's fast model, voicePickForTurn).
 * The same engines Auto may move a turn to: the organization's and the
 * person's rules, the approval level and the workspace the other engine
 * must keep, and never an engine at its usage limit. Null: the turn runs on
 * the bot's model. Kept on this leaf so the turn reads one host entry. */
autoPickForTurn.photoDetour = function photoDetour(bot: BotRecord, base: ModelSelection, speaker: TurnSpeaker, guestConfined: boolean): AutoPick | null {
  const host = getHost();
  if (!bot.imageModelSelection || base.auto === true) return null;
  const payer = host.autoPayerKey(bot, speaker);
  const offered = host.autoEnginesFor({ ...bot, modelSelection: base }, speaker, guestConfined);
  const limited = host.limitFailover.autoExcluded(payer, offered, "quick");
  const engines = offered.filter((engine) => !limited.has(engine.instanceId));
  if (!engines.length) return null;
  return pickPhotoModel({ base, engines: withOwnerPhotoRow(host, bot, engines), catalog: host.autoCatalogLookup, skip: host.autoRefusalsFor(payer), photos: bot.imageModelSelection }, "orchestration");
};
/** The server's picture answers, on the list each bot's owner is authorized
 * to see (pictureSource): one engine for a save, the answers published for a
 * conversation, and the one published for a room member. Kept on this leaf
 * beside the turn's own picks, so the host has one entry for them. */
autoPickForTurn.pictures = {
  engine: (instanceId: string, person: string | null) => ownerPictureEngine(pictureSource(getHost()), instanceId, person),
  conversation: (bot: Host) => botPictureAnswers(pictureSource(getHost(), ownerList), bot),
  member: (bot: Host | null | undefined) => roomMemberReadsPictures(pictureSource(getHost(), ownerList), bot),
};
  return autoPickForTurn;
}
