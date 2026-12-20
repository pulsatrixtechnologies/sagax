import type { ModelCatalog } from "../../contracts.ts";

export const discoveryKey = (cli: string, instanceId?: string) => JSON.stringify([cli, instanceId]);
export const lastSuccessfulCatalog = new Map<string, ModelCatalog>();
export const DISCOVERY_PROBE_TTL_MS = 30_000;
export const discoveryProbeCache = new Map<string, { expiresAt: number; result: Promise<boolean> }>();

export type OpenCodeCatalogLoader = (
  environment: Record<string, string | undefined>,
  cli: string,
  options?: { refresh?: boolean; settleMs?: number; instanceId?: string },
) => Promise<ModelCatalog>;
