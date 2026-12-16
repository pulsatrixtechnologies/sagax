// The decision model's local sources as the one provider list announces
// them (#8129): each source of the `decision` use becomes a source the
// decider can pick (sources.ts). A computer's key stays an unissued grant
// until a decision is made.
//
// One row per real server: a computer's server can be reached by two routes
// of the local model proxy (the server's own probe, and a paired desktop's
// publication). Both carry the same host id, so the first one listed stands
// for the server, and the provider list puts the server's own route first.
// Images and voice read the provider list directly and keep every route.
import { carryKey, type MediaProviderSource } from "../media/provider-sources.ts";
import type { DeciderLocalSource } from "./sources.ts";

export function deciderSourcesFrom(announced: readonly MediaProviderSource[]): DeciderLocalSource[] {
  const seen = new Set<string>();
  const sources: DeciderLocalSource[] = [];
  for (const source of announced) {
    const computer = source.payer === "computer";
    if (computer && source.endpoint) {
      const row = JSON.stringify([source.endpoint, source.model]);
      if (seen.has(row)) continue;
      seen.add(row);
    }
    sources.push(carryKey({
      id: source.id, model: source.model,
      server: source.server ?? (computer ? "" : source.label),
      ...(computer && source.endpoint ? { endpoint: source.endpoint } : {}),
      baseUrl: source.baseUrl,
      ...(computer ? { grant: true } : {}),
    }, source));
  }
  return sources;
}
