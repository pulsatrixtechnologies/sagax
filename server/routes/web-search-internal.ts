// POST /api/internal/web-search: sagax_web_search (2026-10-26). Behind the
// agents capability (see internal-route.ts). The server reads the turn's
// person's provider and key from the sealed store (server/web-search/store.ts),
// adds the key to the HTTP request (server/web-search/providers.ts) and
// answers only the results, wrapped as untrusted data. The key is not in the
// request body, the answer, an error or a log line.
import { wrapUntrusted } from "../../shared/safety-review.ts";
import { WEB_SEARCH_QUERY_MAX } from "../../shared/web-search.ts";
import { personWebSearch } from "../web-search/person-search.ts";
import { formatWebSearchResults, type WebSearchConfig, type WebSearchFetch } from "../web-search/providers.ts";
import type { InternalCapabilityView, InternalRouteHandler } from "./internal-route.ts";
import { PASS } from "./table.ts";

export const WEB_SEARCH_INTERNAL_PATH = "/api/internal/web-search";

export interface WebSearchInternalDeps {
  /** The saved settings of the person this turn is for (the speaker, or the
   * owner for a routine), key included; null when there are none. */
  config(capability: InternalCapabilityView): WebSearchConfig | null;
  /** A refusal for an address the server must not call (an organization
   * server's own network), or null. */
  refuseAddress?(url: string): Promise<string | null>;
  fetch?: WebSearchFetch;
}

export function createWebSearchInternalRoutes(deps: WebSearchInternalDeps): InternalRouteHandler {
  return async ({ res, path, method, json, capability, readBody }) => {
    if (!(method === "POST" && path === WEB_SEARCH_INTERNAL_PATH)) return PASS;
    const body = await readBody();
    const query = typeof body.query === "string" ? body.query.replace(/\s+/g, " ").trim().slice(0, WEB_SEARCH_QUERY_MAX) : "";
    if (!query) return json(res, 400, { error: "query: what to search for." });
    // the one search step a research shares (server/web-search/person-search.ts)
    const found = await personWebSearch(
      { config: () => deps.config(capability), ...(deps.refuseAddress ? { refuseAddress: deps.refuseAddress } : {}), ...(deps.fetch ? { fetch: deps.fetch } : {}) },
      query,
      typeof body.count === "number" ? { count: body.count } : {},
    );
    if (!found.ok) return json(res, found.status, { error: found.error, ...(found.code ? { code: found.code } : {}) });
    return json(res, 200, { text: wrapUntrusted("web search", formatWebSearchResults(query, found.provider, found.results)) });
  };
}
