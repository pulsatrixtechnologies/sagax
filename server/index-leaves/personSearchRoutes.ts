/** The web search and the research of this server, bound to its stores
 * (deep research lot 2). sagax_web_search and start_research search through
 * one step (server/web-search/person-search.ts): the same person's saved
 * provider, behind the same address refusal. The host is read when a request
 * comes in, never when the routes are built. */
import type { RequestAuth } from "../auth/request-auth.ts";
import { researchRoutes } from "../research/wiring.ts";
import type { InternalRouteHandler } from "../routes/internal-route.ts";
import type { RouteHandler } from "../routes/table.ts";
import { createWebSearchInternalRoutes } from "../routes/web-search-internal.ts";
import type { WebSearchScope } from "../web-search/store.ts";

export type Host = Record<string, any>;

export function createPersonSearchRoutes(getHost: () => Host): { internal: InternalRouteHandler[]; person: RouteHandler } {
  // whose settings a turn uses: the speaker's, a routine's owner's
  const searchScope = (threadId: string): WebSearchScope | null => getHost().webSearchScopeForThread(threadId);
  const searchConfig = (scope: WebSearchScope) => getHost().webSearchStore.config(scope);
  const refuseAddress = (url: string): Promise<string | null> => getHost().webSearchAddressRefusal(url);
  const research = researchRoutes({
    dataDir: () => getHost().DATA_DIR,
    organization: () => getHost().IDENTITY.kind === "perspicax",
    sessionPrincipal: (auth: RequestAuth) => getHost().sessionPrincipal(auth),
    searchScope,
    searchConfig,
    refuseAddress,
    ownsThread: (botId, threadId) => Boolean(getHost().connectorThread(botId, threadId)),
    confidential: (threadId) => getHost().store.isConfidentialThread(threadId) === true,
    delegated: () => getHost().delegatedRequest() === true,
    // the page store propose_page uses; a report is a Markdown page
    proposePage: ({ ownerId, pageId, botId, threadId, title, content, conversationOnly }) => {
      const proposed = getHost().publishedPages.propose({
        ...(ownerId ? { ownerId } : {}),
        ...(pageId ? { pageId } : {}),
        // a confidential conversation's report stays in it (the page store's own rule)
        ...(conversationOnly ? { conversationOnly: true } : {}),
        botId,
        threadId,
        title,
        kind: "markdown",
        content,
      });
      return proposed.ok
        ? { ok: true, pageId: proposed.page.id, version: proposed.version.n }
        : { ok: false, status: proposed.status, error: proposed.error };
    },
  });
  return {
    internal: [
      // sagax_web_search (server/routes/web-search-internal.ts): the person's own key
      createWebSearchInternalRoutes({
        config: (capability) => {
          const scope = searchScope(capability.threadId);
          return scope ? searchConfig(scope) : null;
        },
        refuseAddress,
      }),
      // start_research (server/routes/research-internal.ts)
      research.internal,
    ],
    person: research.person,
  };
}
