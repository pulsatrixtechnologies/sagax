// D-20261215-026 (mockup A): Ollama as its own line of the provider list
// (Settings > Account > Connected accounts), beside the other providers,
// with the states the computer's existing model probes give: answered (its
// models and uses, as the served catalog says them), known but not answering
// (offline: "Not responding"), unknown (the probes know no Ollama address:
// no line, its rows stay "This computer"). The served catalog is the one
// source (M-20261130-015, one list, no second probe). Pure; the page draws.
import { isOllamaEndpoint } from "../../../shared/desktop-local-models";
import { OLLAMA_PROVIDER_ID, OLLAMA_PROVIDER_LABEL } from "../../../shared/model-provider";
import type { ProviderCatalog } from "../../../shared/provider-catalog";
import type { LocalModelSettings } from "@/lib/desktop-local-models";
import type { ProviderGroup, ProviderRow } from "@/lib/provider-rows";

/** The catalog's Ollama entry as one line's group, or null when the probes
 * know no Ollama address (no line). */
export function ollamaGroup(catalog: ProviderCatalog | null): ProviderGroup | null {
  const provider = catalog?.providers.find((entry) => entry.id === OLLAMA_PROVIDER_ID);
  if (!provider) return null;
  const row: ProviderRow = {
    id: `local:${OLLAMA_PROVIDER_ID}`, kind: "local", name: OLLAMA_PROVIDER_LABEL, payer: "computer", keyWhere: "none",
    state: provider.state === "connected" ? "connected" : "offline",
    instanceIds: [], brings: [{ models: provider.models.length }], manage: true,
  };
  row.brings.push(...(provider.uses ?? []).filter((use) => use !== "chat"));
  return { id: OLLAMA_PROVIDER_ID, name: OLLAMA_PROVIDER_LABEL, kind: "server", rows: [row], state: row.state };
}

/** This computer's models that are not Ollama's: the ones the served list
 * gives to its Ollama entry are counted on that line, not this one. The
 * catalog not knowing Ollama (or not read yet): every model, the line as
 * before. Same predicate as the server's (isOllamaEndpoint). */
export function computerModelCount(local: LocalModelSettings, catalog: ProviderCatalog | null): number {
  const known = catalog?.providers.some((entry) => entry.id === OLLAMA_PROVIDER_ID) === true;
  const hosts = known ? new Set(local.endpoints.filter((endpoint) => isOllamaEndpoint(endpoint.baseUrl)).map((endpoint) => endpoint.id)) : null;
  return local.published
    .filter((entry) => !hosts?.has(entry.id))
    .reduce((sum, entry) => sum + entry.models.length, 0);
}