// The server's side of the picture test (shared/picture-read.ts): an engine
// of this server in the shape that test reads, and the answers the server
// publishes for a client that holds no engine list (a phone's share sheet,
// a room member someone else owns). Only a boolean leaves here, never an
// engine id or a model id.
import {
  conversationAcceptsPicture,
  mainModelReadsPictures,
  type PictureCatalog,
  type PictureEngine,
  type PicturePick,
} from "../../shared/picture-read.ts";

type RegistryEngine = {
  driverKind?: string;
  models?: PictureEngine["models"];
  adapter?: { capabilities?: { images?: boolean } };
};

export interface PictureRegistry {
  get(instanceId: string): RegistryEngine | null | undefined;
  /** The engine's last known state, when the registry keeps one. */
  knownSnapshot?(instanceId: string): { state?: string } | undefined;
}

/** The model list one person is authorized to see on an engine: the
 * engine's own rows, then that person's model servers and the models of
 * their computer (instanceModelsForViewer, the list the save already checks
 * a model against). The save, the published answers and the turn all read a
 * bot's rows from its owner's list, so a model only that owner's list holds
 * gets one answer everywhere. */
export type OwnerModels = (engine: RegistryEngine, person: string | null) => PictureEngine["models"] | undefined;

/** One engine of this server as the picture test reads it, or undefined when
 * the server has no such engine. `rows` gives the model list of the person
 * the answer is for; without it, the engine's own rows. */
export function pictureEngineOf(
  registry: PictureRegistry,
  instanceId: string | undefined,
  rows?: (engine: RegistryEngine) => PictureEngine["models"] | undefined,
): PictureEngine | undefined {
  const engine = instanceId ? registry.get(instanceId) : undefined;
  if (!instanceId || !engine) return undefined;
  const state = registry.knownSnapshot?.(instanceId)?.state;
  const models = rows?.(engine) ?? engine.models;
  return {
    instanceId,
    ...(engine.driverKind ? { driverKind: engine.driverKind } : {}),
    images: engine.adapter?.capabilities?.images === true,
    ...(models ? { models } : {}),
    ...(state ? { snapshot: { state } } : {}),
  };
}

type PictureBot = { modelSelection?: PicturePick; imageModelSelection?: PicturePick | null; ownerUserId?: string | null };

/** What the server's answers read: its engines, the catalogue, each bot's
 * owner and that owner's model list, and the turn's own answer under Auto. */
export interface PictureSource {
  registry: PictureRegistry;
  catalog?: PictureCatalog;
  /** The bot's owner, in the form `ownerModels` reads; null on a computer with one person. */
  ownerOf?(bot: PictureBot): string | null;
  ownerModels?: OwnerModels;
  /** Under Auto: whether a turn of this bot that carries pictures finds a
   * model that reads them (autoReadsPictures on the rows that turn may take). */
  autoReads?(bot: PictureBot & { modelSelection: PicturePick }, owner: string | null): boolean | undefined;
}

/** One engine as the bot's owner is authorized to see it. `needed` names
 * the models the caller will look up on it: the owner's list is read only
 * when the engine's own list does not hold one of them (a model of the
 * owner's computer, a row of their model server), so a conversation on rows
 * its engine lists costs no more than before. Without `needed` (a save) the
 * owner's list is always read. */
export function ownerPictureEngine(source: PictureSource, instanceId: string | undefined, owner: string | null, needed?: ReadonlyArray<string | undefined>): PictureEngine | undefined {
  const { ownerModels } = source;
  if (!ownerModels) return pictureEngineOf(source.registry, instanceId);
  return pictureEngineOf(source.registry, instanceId, (engine) => {
    const listed = (id: string | undefined) => !id || Boolean(engine.models?.options?.some((row) => row.id === id));
    return needed?.every(listed) ? undefined : ownerModels(engine, owner);
  });
}

/** What the server publishes for one conversation. `picturesAccepted`: a
 * picture sent to it is read, by the model it runs on or by the bot's photo
 * model (for a client that holds no engine list). `autoPictures`, on a
 * conversation under Auto only: its turn finds a model that reads pictures
 * (the app's own test needs it, since only the server knows the rows that
 * turn may take). */
export function botPictureAnswers(source: PictureSource, bot: PictureBot): { picturesAccepted: boolean; autoPictures?: boolean } {
  const { modelSelection } = bot;
  if (!modelSelection) return { picturesAccepted: false };
  const owner = source.ownerOf?.(bot) ?? null;
  const auto = modelSelection.auto === true ? source.autoReads?.({ ...bot, modelSelection }, owner) : undefined;
  // the rows this conversation looks up: its own pinned model, and its photo model
  const photo = bot.imageModelSelection ?? undefined;
  const needed = (instanceId: string | undefined) => [
    instanceId === modelSelection.instanceId && modelSelection.auto !== true ? modelSelection.model : undefined,
    instanceId === photo?.instanceId ? photo?.model : undefined,
  ];
  const picturesAccepted = conversationAcceptsPicture((instanceId) => ownerPictureEngine(source, instanceId, owner, needed(instanceId)), { ...bot, modelSelection }, source.catalog, auto);
  return { picturesAccepted, ...(auto === undefined ? {} : { autoPictures: auto }) };
}

/** A picture sent to this bot's conversation is read (WireBot.picturesAccepted). */
export function botAcceptsPictures(source: PictureSource, bot: PictureBot): boolean {
  return botPictureAnswers(source, bot).picturesAccepted;
}

/** A room member reads a picture with its own model: a room's turn does not
 * run the photo model. Undefined for a member with no engine. */
export function roomMemberReadsPictures(source: PictureSource, bot: PictureBot | null | undefined): boolean | undefined {
  const selection = bot?.modelSelection;
  if (!bot || !selection?.instanceId) return undefined;
  const owner = source.ownerOf?.(bot) ?? null;
  const auto = selection.auto === true ? source.autoReads?.({ ...bot, modelSelection: selection }, owner) : undefined;
  return mainModelReadsPictures(ownerPictureEngine(source, selection.instanceId, owner, [selection.auto === true ? undefined : selection.model]), selection, source.catalog, auto);
}
