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

export interface PictureRegistry {
  get(instanceId: string): {
    driverKind?: string;
    models?: PictureEngine["models"];
    adapter?: { capabilities?: { images?: boolean } };
  } | null | undefined;
  /** The engine's last known state, when the registry keeps one. */
  knownSnapshot?(instanceId: string): { state?: string } | undefined;
}

/** One engine of this server as the picture test reads it, or undefined when
 * the server has no such engine. */
export function pictureEngineOf(registry: PictureRegistry, instanceId: string | undefined): PictureEngine | undefined {
  const engine = instanceId ? registry.get(instanceId) : undefined;
  if (!instanceId || !engine) return undefined;
  const state = registry.knownSnapshot?.(instanceId)?.state;
  return {
    instanceId,
    ...(engine.driverKind ? { driverKind: engine.driverKind } : {}),
    images: engine.adapter?.capabilities?.images === true,
    ...(engine.models ? { models: engine.models } : {}),
    ...(state ? { snapshot: { state } } : {}),
  };
}

type PictureBot = { modelSelection?: PicturePick; imageModelSelection?: PicturePick | null };

/** A picture sent to this bot's conversation is read: by the model it runs
 * on, or by the bot's photo model (WireBot.picturesAccepted). */
export function botAcceptsPictures(registry: PictureRegistry, bot: PictureBot, catalog?: PictureCatalog): boolean {
  if (!bot.modelSelection) return false;
  return conversationAcceptsPicture((instanceId) => pictureEngineOf(registry, instanceId), { ...bot, modelSelection: bot.modelSelection }, catalog);
}

/** A room member reads a picture with its own model: a room's turn does not
 * run the photo model. Undefined for a member with no engine. */
export function roomMemberReadsPictures(registry: PictureRegistry, bot: PictureBot | null | undefined, catalog?: PictureCatalog): boolean | undefined {
  const selection = bot?.modelSelection;
  if (!selection?.instanceId) return undefined;
  return mainModelReadsPictures(pictureEngineOf(registry, selection.instanceId), selection, catalog);
}
