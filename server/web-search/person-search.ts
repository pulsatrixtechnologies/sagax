// One search with a person's own provider: their saved settings, the address
// an organization server must not call, then the HTTP call. sagax_web_search
// (server/routes/web-search-internal.ts) and a research
// (server/research/research.ts) both search through this one step, so the
// refusal and the sentences are written once. The key is read just before the
// call and is never part of what this answers.
import type { WebSearchProviderId } from "../../shared/web-search.ts";
import { runWebSearch, WebSearchError, type WebSearchConfig, type WebSearchFetch, type WebSearchResult } from "./providers.ts";
import { readyConfig } from "./store.ts";

/** What a person with no provider, or with one that cannot search yet, reads. */
export const NO_WEB_SEARCH_PROVIDER = "No web search provider is set up for this person. They can add one in Settings > Models > Web search.";

export interface PersonSearchDeps {
  /** The saved settings of the person this search is for, key included; null
   * when there are none. */
  config(): WebSearchConfig | null;
  /** A refusal for an address the server must not call (an organization
   * server's own network), or null. */
  refuseAddress?(url: string): Promise<string | null>;
  fetch?: WebSearchFetch;
}

export type PersonSearchOutcome =
  | { ok: true; provider: WebSearchProviderId; results: WebSearchResult[] }
  /** 404: no provider. 403: an address this server does not call. 502: the provider failed. */
  | { ok: false; status: 404 | 403 | 502; error: string; code?: WebSearchError["code"] };

export async function personWebSearch(deps: PersonSearchDeps, query: string, options: { count?: number } = {}): Promise<PersonSearchOutcome> {
  const config = deps.config();
  if (!config || !readyConfig(config)) return { ok: false, status: 404, error: NO_WEB_SEARCH_PROVIDER };
  if (config.baseUrl && deps.refuseAddress) {
    const refusal = await deps.refuseAddress(config.baseUrl);
    if (refusal) return { ok: false, status: 403, error: refusal };
  }
  try {
    const results = await runWebSearch(config, query, {
      ...(options.count !== undefined ? { count: options.count } : {}),
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });
    return { ok: true, provider: config.provider, results };
  } catch (error) {
    if (error instanceof WebSearchError) return { ok: false, status: 502, error: error.message, code: error.code };
    return { ok: false, status: 502, error: "The web search failed." };
  }
}
