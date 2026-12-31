import type { ModelCatalog } from "../../contracts.ts";

// Prices follow a discovery key across refreshes, without adding retired
// options to the picker or serializing prices into the public catalog.
export const catalogPrices = new WeakMap<ModelCatalog, ReadonlyMap<string, boolean>>();

/** Whether a model costs nothing to run: Zen's own price when `models
 * --verbose` last reported one for this instance, else a separated `free` suffix. */
export function isFreeOpenCodeModel(id: string, catalog?: ModelCatalog): boolean {
  const free = catalog && catalogPrices.get(catalog)?.get(id);
  return free ?? /(?:^|[-_/:])free$/iu.test(id);
}

/** The model Sagax runs when nobody chose one, or when the chosen one is
 * gone. OpenCode's own pick (`current`) wins when it is free. Otherwise a
 * free model does: OpenCode 2 with a key picks a paid model on its own, and
 * a silent switch to per-token billing is not ours to make. */
export function preferredOpenCodeModel(offered: readonly string[], current?: string | null, catalog?: ModelCatalog): string {
  if (current && offered.includes(current) && isFreeOpenCodeModel(current, catalog)) return current;
  const free = offered.filter((id) => isFreeOpenCodeModel(id, catalog));
  return free.find((id) => id.startsWith("opencode/"))
    ?? free[0]
    ?? "";
}

export const discoveryKey = (cli: string, instanceId?: string) => JSON.stringify([cli, instanceId]);
export const lastSuccessfulCatalog = new Map<string, ModelCatalog>();
export const DISCOVERY_PROBE_TTL_MS = 30_000;
export const discoveryProbeCache = new Map<string, { expiresAt: number; result: Promise<boolean> }>();

export type OpenCodeCatalogLoader = (
  environment: Record<string, string | undefined>,
  cli: string,
  options?: { refresh?: boolean; settleMs?: number; instanceId?: string },
) => Promise<ModelCatalog>;

export function updateDiscoveryCatalog(key: string, catalog: ModelCatalog | null): ModelCatalog | undefined {
  const previous = lastSuccessfulCatalog.get(key);
  if (!catalog) return previous;
  // ACP only reports variants for the current model. Keep known choices
  // when discovery omits them, but respect an explicit empty list.
  if (previous) {
    const priorPrices = catalogPrices.get(previous);
    if (priorPrices) catalogPrices.set(catalog, new Map([...priorPrices, ...catalogPrices.get(catalog) ?? []]));
    const known = new Map(previous.options.map(({ id, variants }) => [id, variants]));
    for (const option of catalog.options) {
      const variants = known.get(option.id);
      if (option.variants === undefined && variants?.length) option.variants = variants;
    }
  }
  // A refresh without prices may have provisionally picked a paid model.
  catalog.default = preferredOpenCodeModel(catalog.options.map(option => option.id), catalog.default, catalog);
  lastSuccessfulCatalog.set(key, catalog);
  return catalog;
}
