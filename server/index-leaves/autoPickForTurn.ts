// @ts-nocheck
/** autoPickForTurn (#1388). Pure move from server/index.ts. */
import { modeEnginesNow } from "./modeEnginesNow.ts";
import { deciderReady } from "../decider/index.ts";
import { decideTaskClass } from "../decider/task-class.ts";
import { type AutoRequest, type AutoChainEntry, type TaskClass, type TaskInput, autoReadsPictures, pickOrchestrationModel, pickPhotoModel, pickWorkerModel, wordsToClassify } from "../models/model-auto.ts";
import { botPictureAnswers, ownerPictureEngine, roomMemberReadsPictures, type PictureSource } from "../models/picture-engines.ts";
import { modelOn } from "../../shared/offered-models.ts";
import { engineModelReadsPictures } from "../../shared/picture-read.ts";
import { effortForWork, heavyWorthy, modesAtLimit, pickModeModel, resolveModes } from "../models/model-mode.ts";
import { isForcedModelMode, type ModeResolution, type ModelMode } from "../../shared/model-mode.ts";
import { effortAcceptedByEngine } from "../../shared/ultracode-effort.ts";
import type { EffortLevel } from "../../shared/wire.ts";
import { statSync } from "node:fs";
export type Host = Record<string, any>;

/** A bot's owner as the owner's model list is keyed (instanceModelsForViewer),
 * the same form the save checks a model under (checkedModelSelection). */
function pictureOwner(host: Host, bot: Host): string | null {
  return String(host.effectiveBotOwner?.(bot) ?? "").trim().toLowerCase() || null;
}

function turnRequests(host: Host, bot: Host, engines: Host[], modeEngines: Host[], skip: AutoChainEntry[]) {
  // #4329 lot 5: the engines the owner chose to run with come right after the bot's own
  const request = { base: bot.modelSelection, engines, catalog: host.autoCatalogLookup, skip, ...(host.autoHarnessesFor ? { harness: host.autoHarnessesFor(bot) } : {}), ...(host.autoModeModelsFor ? { modeModels: host.autoModeModelsFor(bot) } : {}) };
  const modeRequest = { ...request, engines: modeEngines };
  return { request, modeRequest };
}

/** The work a turn's words describe, as Auto reads it: work a bot handed out
 * with the target bot's title and soul and its attachments' sizes, the
 * person's own turn as the quick reading takes it (parsedQuickTask). One
 * reading for the pick and for the question to the decision model. */
function turnTask(host: Host, bot: Host, text: string, worker: boolean): TaskInput {
  if (!worker) return host.parsedQuickTask(text);
  const role = [bot.title, bot.soul?.slice(0, 2_000)].filter(Boolean).join("\n");
  const parsed = host.attachmentsInText(text);
  const attachments = parsed.attachments.map((item) => {
    let bytes: number | undefined;
    try { bytes = item.path ? statSync(item.path).size : undefined; } catch { bytes = undefined; }
    return { kind: item.kind, ...(item.name ? { name: item.name } : {}), ...(bytes !== undefined ? { bytes } : {}) };
  });
  return { text: parsed.text, attachments, ...(role ? { role } : {}) };
}

function forcedPick(request: AutoRequest) {
  const mode = request.base.mode;
  return isForcedModelMode(mode) ? pickModeModel(request, mode) : null;
}

/** What the server's picture answers read (server/models/picture-engines.ts):
 * its engines, the catalogue, each bot's owner and the model list that owner
 * is authorized to see, and under Auto the turn's own chain on the rows that
 * turn may take across eligible engines. */
function pictureSource(host: Host, ownerList: (engine: Host, person: string | null) => unknown = (engine, person) => host.instanceModelsForViewer(engine, person)): PictureSource {
  return {
    registry: host.registry,
    ...(typeof host.autoCatalogLookup === "function" ? { catalog: host.autoCatalogLookup } : {}),
    ownerOf: (bot) => pictureOwner(host, bot),
    ...(typeof host.instanceModelsForViewer === "function" ? { ownerModels: (engine, person) => ownerList(engine, person) } : {}),
    autoReads: (bot) => {
      if (typeof host.autoCatalogLookup !== "function") return undefined;
      // A frame uses the owner's turn policy and cached readiness, without refreshing probes.
      const { engines, modeEngines, refused } = modeEnginesNow(host, bot, { origin: "person" }, false, true);
      const { request, modeRequest } = turnRequests(host, bot, engines, modeEngines, refused);
      const picked = forcedPick(modeRequest);
      if (!picked) return autoReadsPictures(request);
      const { instanceId, model } = picked.selection;
      return engineModelReadsPictures(modeEngines.find((engine) => engine.instanceId === instanceId), model, request.catalog);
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
    const kept = { id: row.id, label: row.label || row.id, ...(row.local ? { local: true as const } : {}), ...(row.images === true || row.images === false ? { images: row.images } : {}), ...(row.effortLevels ? { effortLevels: row.effortLevels } : {}) };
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
  /** The turn is on a live call, whose own level holds (server/turns/turn-effort.ts). */
  onCall?: boolean;
  /** #8129: what the decision model read this request as (readTaskClass,
   * below). It stands in for the keyword scores; absent, they decide. */
  taskClass?: TaskClass;
}): { pick: AutoPick; payer: string; modes?: Record<ModelMode, ModeResolution> } | null {
  const host = getHost();
  const { bot } = input;
  const decided = input.taskClass ? { decidedClass: input.taskClass } : {};
  if (bot.modelSelection.auto !== true) return null;
  // An engine at its usage limit for this payer waits for the reset, a hidden provider is never a
  // mode's new choice, plain Auto may still continue on the hidden base: see modeEnginesNow
  // (M-20261126-101, M-20261129-006, D-20261126-018). With every engine at its limit, the turn keeps
  // its list and the limit says when (the menu's preview names no model: modesAtLimit).
  const { payer, refused, offered, engines, allLimited, modeEngines } = modeEnginesNow(host, bot, input.speaker, input.guestConfined === true);
  const skip = [...refused, ...(input.skip ?? [])];
  const { request, modeRequest } = turnRequests(host, bot, engines, modeEngines, skip);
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
  // #5658: with no level chosen, the effort follows the work as the model does. A pick Heavy made has its
  // own, a live call keeps the call's level, and a continuation keeps that of the turn it continues.
  const held = (pick: AutoPick, work: () => EffortLevel | undefined = () => ownEffort(pick)): AutoPick => {
    if (isForcedModelMode(bot.modelSelection.mode)) return pick;
    const level = bot.modelSelection.effort;
    const engine = engines.find((candidate) => candidate.instanceId === pick.selection.instanceId);
    if (level) return engine?.effortLevels && effortAcceptedByEngine(level, engine.effortLevels) ? { ...pick, selection: { ...pick.selection, effort: level } } : pick;
    const chosen = pick.mode || input.onCall ? undefined : work();
    return chosen ? { ...pick, selection: { ...pick.selection, effort: chosen } } : pick;
  };
  /** The level for this turn's words, on the model the pick took. */
  const ownEffort = (pick: AutoPick, pool: typeof engines = engines): EffortLevel | undefined => {
    // no words (a warm, the menu's preview): no work to read, so no level
    if (!input.text.trim()) return undefined;
    const engine = pool.find((candidate) => candidate.instanceId === pick.selection.instanceId);
    return engine && effortForWork(pick.taskClass ?? "general", engine, pick.selection.model);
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
          ...(record.classifiedBy ? { classifiedBy: record.classifiedBy } : {}),
          chain: [{ instanceId: record.instanceId, model: record.model }, { instanceId: bot.modelSelection.instanceId, model: bot.modelSelection.model }]
        }, () => record.effort)
      };
    }
  }
  const worker = input.role === "worker" || (input.role === "continue" && input.fallback === "worker");
  // A message that carries pictures runs on the bot's photo model, the
  // owner's own choice: before a mode, Heavy or the words decide. Auto's
  // effort still holds when that engine accepts it.
  if (input.photos && bot.imageModelSelection) {
    const pool = withOwnerPhotoRow(host, bot, engines);
    const photo = pickPhotoModel({ ...request, engines: pool, photos: bot.imageModelSelection }, worker ? "worker" : "orchestration");
    // the level is read on the same rows, the owner's own one among them
    if (photo) return { payer, pick: held(photo, () => ownEffort(photo, pool)) };
  }
  if (worker) {
    return { payer, pick: held(onAccount(pickWorkerModel({ ...request, task: { ...turnTask(host, bot, input.text, true), ...decided } }))) };
  }
  // #4900, #5088: the person chose Fast, Expert or Heavy in the composer: the
  // mode's rule picks among the engines they can use (never a pinned model's
  // own engine rule: a call turn takes the pick as a typed turn does, #4888).
  // With nothing usable for the mode the bot's Auto reads the request as before.
  // M-20261129-006: modes resolve and pick only on modeEngines (never a hidden provider).
  const modes = input.withModes ? { modes: allLimited ? modesAtLimit(resolveModes(modeRequest), host.limitFailover.limitedUntil(payer, offered)) : resolveModes(modeRequest) } : {};
  // D-20261126-005: Build is no mode (shared/model-mode.ts); a selection that
  // still names it is no forced mode, so the turn runs as Auto (the request is read)
  const picked = forcedPick(modeRequest);
  if (picked) return { payer, pick: onAccount(picked, modeEngines), ...modes };
  // D-20261119-086: plain Auto takes Heavy on a big or risky request (the
  // team's row says so in one line); the bot's choice stays Auto
  const why = input.role === "orchestration" ? heavyWorthy(input.text) : null;
  if (why) {
    const heavy = pickModeModel(modeRequest, "heavy");
    if (heavy?.team?.length) return { payer, pick: held(onAccount({ ...heavy, autoHeavy: why }, modeEngines)), ...modes };
  }
  const quick = turnTask(host, bot, input.text, false);
  return { payer, pick: held(onAccount(pickOrchestrationModel(request, { ...quick, ...decided }))), ...modes };

}
/** #8129 [D-20261215-035]: asks the decision model what kind of request this
 * turn's words are (server/decider/task-class.ts), for the asynchronous
 * callers to pass back as `taskClass` before the pick. Only for a choice
 * Auto makes from the words: never for a pinned model, a mode the person
 * chose for their own turn, a message the bot's photo model answers, or a
 * request whose class is a fact (an attached image, a very large request),
 * or a request plain Auto hands to Heavy (heavyWorthy, as the pick reads it):
 * the class would not be used.
 * Returns nothing, synchronously, when no question goes out (the job or the
 * decider is off, no key): the turn then gains no wait at all. A question
 * that fails or runs out of time resolves to nothing: the keywords decide. */
autoPickForTurn.readTaskClass = function readTaskClass(input: {
  bot: BotRecord;
  role: "orchestration" | "worker";
  text: string;
  photos?: number;
  signal?: AbortSignal;
}): Promise<TaskClass | undefined> | undefined {
  try {
    const host = getHost();
    const { bot } = input;
    if (bot.modelSelection.auto !== true) return undefined;
    const worker = input.role === "worker";
    if (!worker && isForcedModelMode(bot.modelSelection.mode)) return undefined;
    if (input.photos && bot.imageModelSelection) return undefined;
    if (input.role === "orchestration" && heavyWorthy(input.text)) return undefined;
    if (!host.decider || !deciderReady(host.cfg ?? {}, "taskClass")) return undefined;
    const words = wordsToClassify(turnTask(host, bot, input.text, worker));
    if (!words) return undefined;
    return decideTaskClass(host.decider, { text: words, ...(bot.title ? { botTitle: bot.title } : {}) }, input.signal ? { signal: input.signal } : {})
      .then((reading) => reading.kind === "class" ? reading.taskClass : undefined, () => undefined);
  } catch {
    return undefined;
  }
};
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
