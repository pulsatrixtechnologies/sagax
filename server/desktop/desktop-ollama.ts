// D-20261215-026, LOT A: Ollama as its own entry in the provider list
// (shared/provider-catalog.ts). What the same existing computer model probes
// say, of the Ollama usual port: the computers the person reaches, their
// published catalogs, a solo server's own probes. No second probe, ever.
// DesktopLocalModels.ollama delegates here; the class keeps the file readable.
import { isOllamaEndpoint } from "../../shared/desktop-local-models.ts";
import type { OllamaProbe } from "../../shared/ollama-probe.ts";
import { readyMedia, type PublishedEndpoint } from "./local-model-catalog.ts";
import type { AnnouncedModels } from "../../shared/local-model-engines.ts";

/** What the Ollama entry reads of each computer: the saved addresses and who
 * may use them, the solo server's own probe catalog if any, and the live
 * publications. PersonSettings and Publication fit structurally. */
export interface OllamaSources<S> {
  people: Map<string, S>;
  reaches(owner: string, settings: S, who: string): boolean;
  soloCatalogs?: Map<string, { endpoints: PublishedEndpoint[] }>;
  publications(owner: string): Array<{ endpoints: PublishedEndpoint[] }>;
}

/** Null when no address of theirs is on the Ollama port. */
export function ollamaProbe<S extends { expose: boolean; endpoints: readonly { id: string; baseUrl: string }[] }>(person: string | null, sources: OllamaSources<S>): OllamaProbe | null {
  const who = person?.trim().toLowerCase();
  if (!who) return null;
  let hostIds: string[] | null = null;
  let responded = false;
  const uses: AnnouncedModels = {};
  for (const owner of new Set([who, ...sources.people.keys()])) {
    const settings = sources.people.get(owner);
    if (!settings?.expose || !sources.reaches(owner, settings, who)) continue;
    const ollama = settings.endpoints.filter((row) => isOllamaEndpoint(row.baseUrl));
    if (!ollama.length) continue;
    hostIds ??= [];
    const own = owner === who ? sources.soloCatalogs?.get(owner) : undefined;
    const list = [...(own ? [own] : []), ...sources.publications(owner)];
    for (const endpoint of ollama) {
      hostIds.push(endpoint.id);
      for (const publication of list) {
        const row = publication.endpoints.find((entry) => entry.id === endpoint.id);
        if (!row) continue;
        responded = true;
        const ready = readyMedia(row);
        for (const use of Object.keys(ready) as (keyof AnnouncedModels)[]) {
          uses[use] = [...new Set([...(uses[use] ?? []), ...ready[use]!])];
        }
      }
    }
  }
  if (!hostIds?.length) return null;
  return { hostIds: [...new Set(hostIds)], responded, ...(Object.keys(uses).length ? { uses } : {}) };
}