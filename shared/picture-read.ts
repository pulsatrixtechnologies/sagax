/** Whether a listed model can read the pictures a message carries.
 * An announced `images` flag wins. A row the server did not classify stays,
 * unless the catalogue says that model does not read pictures. */
export function modelReadsPictures(
  option: { images?: boolean } | undefined,
  catalog?: { vision?: boolean },
): boolean {
  if (!option || option.images === false) return false;
  if (option.images === true) return true;
  return catalog?.vision !== false;
}

/** What the catalogue says about one model, and how it is asked. */
export type PictureFacts = { vision?: boolean };
export type PictureCatalog = (driverKind: string, modelId: string) => PictureFacts | undefined;

type PictureRow = { id: string; images?: boolean; custom?: boolean; local?: boolean; localNetwork?: boolean };

/** An engine as each side holds it. The app's list says `capabilities.images`
 * and the turn's own list says `images`; both mean the engine takes pictures
 * in a message. `unranked` holds the rows a turn keeps for a hand pick. */
export interface PictureEngine {
  instanceId?: string;
  driverKind?: string;
  capabilities?: { images?: boolean } | null;
  images?: boolean;
  models?: { options?: readonly PictureRow[] };
  unranked?: readonly PictureRow[];
  snapshot?: { state?: string };
}

export interface PicturePick {
  instanceId?: string;
  model?: string;
  auto?: boolean;
}

/** The engine takes pictures in a message. Never enough by itself for a
 * pinned model: engineModelReadsPictures asks the row too. */
export function engineTakesPictures(engine: PictureEngine | undefined): boolean {
  return engine?.capabilities?.images === true || engine?.images === true;
}

function rowOf(engine: PictureEngine | undefined, modelId: string | undefined): PictureRow | undefined {
  if (!modelId) return undefined;
  return engine?.models?.options?.find((option) => option.id === modelId) ?? engine?.unranked?.find((option) => option.id === modelId);
}

/** The one question every place asks: can this model, on this engine, read a
 * picture? The engine must take pictures, then the model's row decides
 * (modelReadsPictures). A model the engine does not list has no row, so
 * nothing says it cannot: the engine's answer stands, on every side alike
 * (the app holds no catalogue to ask). `need: "listed"` is for a choice that
 * must be offered now (the photo model): an unlisted model is then a no. */
export function engineModelReadsPictures(
  engine: PictureEngine | undefined,
  modelId: string | undefined,
  catalog?: PictureCatalog,
  need?: "listed",
): boolean {
  if (!engineTakesPictures(engine)) return false;
  const row = rowOf(engine, modelId);
  if (!row) return need !== "listed";
  return modelReadsPictures(row, catalog && engine?.driverKind ? catalog(engine.driverKind, row.id) : undefined);
}

/** The bot's own model. A pinned model is engineModelReadsPictures, so a
 * row known not to read pictures does not, even when another row on the
 * same engine does. A room member asks this too: a room's turn does not run
 * the photo model.
 *
 * Under Auto the turn picks the model, among rows only the server can name
 * (the owner's switches, the catalogue's ranking). `auto` is the server's
 * answer: whether that turn finds a model that reads pictures
 * (autoReadsPictures, server/models/model-auto.ts). The server computes it
 * and every other side reads it. Without an answer (an older server) the
 * same test is asked of the rows this side holds: the engine takes pictures
 * and lists a row Auto may pick that reads them. The engine alone never
 * decides. */
export function mainModelReadsPictures(
  engine: PictureEngine | undefined,
  selection: PicturePick | null | undefined,
  catalog?: PictureCatalog,
  auto?: boolean,
): boolean {
  if (selection?.auto === true) {
    if (auto !== undefined) return auto;
    return (engine?.models?.options ?? []).some((row) => autoMayPick(row) && engineModelReadsPictures(engine, row.id, catalog));
  }
  if (!engineTakesPictures(engine)) return false;
  return engineModelReadsPictures(engine, selection?.model, catalog);
}

/** Auto never picks a custom id, a model of this computer or a row of a
 * server on this network by itself: those are picked by hand (D-20261119-027). */
function autoMayPick(row: PictureRow): boolean {
  return !row.custom && !row.local && !row.localNetwork;
}

/** The saved photo model, once its engine is up, lists it, and its row can read pictures. */
export function photoChoiceReadsPictures(
  engine: PictureEngine | undefined,
  selection: PicturePick | null | undefined,
  catalog?: PictureCatalog,
): boolean {
  if (!selection?.instanceId || !selection.model) return false;
  if (engine?.snapshot?.state !== "available") return false;
  return engineModelReadsPictures(engine, selection.model, catalog, "listed");
}

/** An engine is offered in the photo menu when it takes pictures and lists
 * a row that reads them. */
export function engineOffersPictureModel(engine: PictureEngine | undefined, catalog?: PictureCatalog): boolean {
  return (engine?.models?.options ?? []).some((option) => engineModelReadsPictures(engine, option.id, catalog, "listed"));
}

/** `autoPictures` is the server's answer for this conversation under Auto
 * (WireBot.autoPictures, WireTask.autoPictures), as the app holds it. */
type PictureBot = { modelSelection: PicturePick; imageModelSelection?: PicturePick | null; autoPictures?: boolean };

/** A conversation with one bot reads a picture when the bot's own model does,
 * or its photo model does. `engineOf` finds an engine in the caller's list.
 * `auto` is the server's answer for a turn under Auto (mainModelReadsPictures):
 * the server passes what it just computed, the app holds it on the bot. */
export function conversationAcceptsPicture(
  engineOf: (instanceId: string | undefined) => PictureEngine | undefined,
  bot: PictureBot,
  catalog?: PictureCatalog,
  auto: boolean | undefined = bot.autoPictures,
): boolean {
  const photo = bot.imageModelSelection ?? undefined;
  return mainModelReadsPictures(engineOf(bot.modelSelection.instanceId), bot.modelSelection, catalog, auto)
    || photoChoiceReadsPictures(photo?.instanceId ? engineOf(photo.instanceId) : undefined, photo, catalog);
}

/** A direct chat may attach a picture. Paste, send, drop, retry, the durable
 * queue and a screen capture all ask this, over the list the app holds. An
 * engine list that was not read is unknown, so the picture goes up and the
 * server decides. `bot` is the conversation as it runs (threadConversation):
 * the thread's own model when it has one, and the server's Auto answer. */
export function directChatAcceptsPicture<E extends PictureEngine & { instanceId: string }>(
  instances: readonly E[],
  bot: (PictureBot & { publicProfile?: boolean }) | undefined,
): boolean {
  if (!bot) return false;
  const engineOf = (instanceId: string | undefined) => instances.find((instance) => instance.instanceId === instanceId);
  if (instances.length === 0 && !bot.publicProfile) return true;
  return conversationAcceptsPicture(engineOf, bot);
}

/** The conversation as it runs on one of a bot's threads: the thread's own
 * model when it has one, and the server's Auto answer for that thread. The
 * photo model is the bot's. Every gate of the app judges this, never the
 * bot's default: the composer (currentTaskBot, src/state/store/model.ts,
 * which reads these two fields here), the durable queue and a screen
 * capture. */
export function threadConversation<B extends PictureBot & { tasks?: ReadonlyArray<{ threadId: string; modelSelection?: PicturePick; autoPictures?: boolean }> }>(
  bot: B,
  threadId: string | undefined,
): B {
  const task = threadId ? bot.tasks?.find((candidate) => candidate.threadId === threadId) : undefined;
  if (!task) return bot;
  return { ...bot, modelSelection: task.modelSelection ?? bot.modelSelection, autoPictures: task.autoPictures };
}

type PictureOption = { id: string; images?: boolean };
type PictureInstance = { driverKind?: string; models?: { options?: readonly PictureOption[] } };

/** The pictures flag the menu and the composer read. A silent row the
 * catalogue says cannot read pictures becomes `images: false`. An announced
 * flag stays. A row the catalogue does not classify stays unmarked. The
 * caller's row is not changed. */
export function withCatalogPictures<T extends PictureInstance>(
  instances: readonly T[],
  catalog: PictureCatalog,
): T[] {
  return instances.map((instance) => {
    const options = instance.models?.options;
    if (!options?.length || !instance.driverKind) return instance;
    let changed = false;
    const next = options.map((option) => {
      if (option.images === true || option.images === false) return option;
      if (modelReadsPictures(option, catalog(instance.driverKind!, option.id))) return option;
      changed = true;
      return { ...option, images: false };
    });
    if (!changed) return instance;
    return { ...instance, models: { ...instance.models, options: next } };
  });
}
