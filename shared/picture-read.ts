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

export interface PictureEngine {
  instanceId?: string;
  capabilities?: { images?: boolean } | null;
  models?: { options?: readonly { id: string; images?: boolean }[] };
  snapshot?: { state?: string };
}

export interface PicturePick {
  instanceId?: string;
  model?: string;
  auto?: boolean;
}

/** The settings row's answer for the bot's own model. The engine must take
 * pictures. On Auto that is enough: the turn picks a model that reads them.
 * A pinned row is modelReadsPictures, so a row known not to read pictures
 * does not, even when another row on the same engine does. */
export function mainModelReadsPictures(
  engine: PictureEngine | undefined,
  selection: PicturePick | null | undefined,
  catalog?: { vision?: boolean },
): boolean {
  if (!engine?.capabilities?.images) return false;
  if (selection?.auto === true) return true;
  const row = engine.models?.options?.find((option) => option.id === selection?.model);
  return modelReadsPictures(row, catalog);
}

/** The saved photo model, once its engine is up and its row can read pictures. */
export function photoChoiceReadsPictures(
  engine: PictureEngine | undefined,
  selection: PicturePick | null | undefined,
  catalog?: { vision?: boolean },
): boolean {
  if (!selection?.instanceId || !selection.model) return false;
  if (!engine || engine.capabilities?.images !== true || engine.snapshot?.state !== "available") return false;
  const row = engine.models?.options?.find((option) => option.id === selection.model);
  return modelReadsPictures(row, catalog);
}

/** An engine is offered in the photo menu when it takes pictures and lists
 * a row that reads them. */
export function engineOffersPictureModel(engine: PictureEngine | undefined): boolean {
  return engine?.capabilities?.images === true && (engine.models?.options ?? []).some((option) => modelReadsPictures(option));
}

/** A direct chat may attach a picture. Paste, send, drop, retry, the durable
 * queue and a screen capture all ask this. The bot's own model and the photo
 * model share modelReadsPictures. An engine list that was not read is unknown,
 * so the picture goes up and the server decides. */
export function directChatAcceptsPicture<E extends PictureEngine & { instanceId: string }>(
  instances: readonly E[],
  bot: {
    modelSelection: PicturePick;
    imageModelSelection?: PicturePick | null;
    publicProfile?: boolean;
  } | undefined,
): boolean {
  if (!bot) return false;
  const own = instances.find((instance) => instance.instanceId === bot.modelSelection.instanceId);
  const photo = bot.imageModelSelection ?? undefined;
  const photoEngine = photo?.instanceId ? instances.find((instance) => instance.instanceId === photo.instanceId) : undefined;
  const photoReads = photoChoiceReadsPictures(photoEngine, photo);
  if (own) return mainModelReadsPictures(own, bot.modelSelection) || photoReads;
  if (bot.publicProfile) return photoReads;
  if (instances.length === 0) return true;
  return photoReads;
}

type PictureOption = { id: string; images?: boolean };
type PictureInstance = { driverKind?: string; models?: { options?: readonly PictureOption[] } };

/** The pictures flag the menu and the composer read. A silent row the
 * catalogue says cannot read pictures becomes `images: false`. An announced
 * flag stays. A row the catalogue does not classify stays unmarked. The
 * caller's row is not changed. */
export function withCatalogPictures<T extends PictureInstance>(
  instances: readonly T[],
  catalog: (driverKind: string, modelId: string) => { vision?: boolean } | undefined,
): T[] {
  return instances.map((instance) => {
    const options = instance.models?.options;
    if (!options?.length || !instance.driverKind) return instance;
    let changed = false;
    const next = options.map((option) => {
      if (option.images === true || option.images === false) return option;
      if (catalog(instance.driverKind!, option.id)?.vision !== false) return option;
      changed = true;
      return { ...option, images: false };
    });
    if (!changed) return instance;
    return { ...instance, models: { ...instance.models, options: next } };
  });
}
