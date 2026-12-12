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
