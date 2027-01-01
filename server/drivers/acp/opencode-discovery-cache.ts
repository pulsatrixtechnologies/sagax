import type { ModelCatalog } from "../../contracts.ts";

// Prices follow a discovery key across refreshes, without adding retired
// options to the picker or serializing prices into the public catalog.
export const catalogPrices = new WeakMap<ModelCatalog, ReadonlyMap<string, boolean>>();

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
  lastSuccessfulCatalog.set(key, catalog);
  return catalog;
}
