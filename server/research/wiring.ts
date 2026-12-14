// The research wiring (deep research lot 2), kept out of the server root so
// server/index.ts stays the size it is: one place builds what the internal
// route and the person's routes take, each bound to the one existing path it
// needs (the run store, the web search step, the page store).
import type { RequestAuth } from "../auth/request-auth.ts";
import { createResearchInternalRoutes, type ResearchInternalDeps } from "../routes/research-internal.ts";
import { createResearchRoutes } from "../routes/research.ts";
import type { InternalRouteHandler } from "../routes/internal-route.ts";
import type { RouteHandler } from "../routes/table.ts";
import { personWebSearch, type PersonSearchDeps } from "../web-search/person-search.ts";
import type { WebSearchConfig } from "../web-search/providers.ts";
import type { WebSearchScope } from "../web-search/store.ts";
import { RESEARCH_SEARCH_RESULTS } from "./research.ts";
import { researchScope, type ResearchScope } from "./store.ts";

/** What only the server can give a research. Each is read when a request
 * comes in, never when the routes are built. */
export interface ResearchWiringDeps {
  dataDir(): string;
  organization(): boolean;
  /** The person a signed-in session is. */
  sessionPrincipal(auth: RequestAuth): string | null;
  /** Whose web search settings a turn on this conversation uses: the person
   * who asked (the speaker, a routine's owner), the scope sagax_web_search
   * reads the key with. null when the turn names no person. */
  searchScope(threadId: string): WebSearchScope | null;
  /** That person's saved provider, key included. */
  searchConfig(scope: WebSearchScope): WebSearchConfig | null;
  /** The address refusal sagax_web_search applies. */
  refuseAddress?: PersonSearchDeps["refuseAddress"];
  fetch?: PersonSearchDeps["fetch"];
  /** Whether this bot's conversation store holds this thread. */
  ownsThread(botId: string, threadId: string): boolean;
  /** Whether a conversation is confidential: its research stays in it. */
  confidential(threadId: string): boolean;
  /** Whether this request is made on the person's behalf (a bot acting as
   * them, an AI client): such a request reaches no confidential conversation. */
  delegated(): boolean;
  /** The page store propose_page uses. */
  proposePage: ResearchInternalDeps["propose"];
}

/** Whose run a turn starts: the person whose key its search uses, so the run
 * file, its private page and the key are one person's. In a room that is the
 * member who asked, never the room's or the bot's owner. */
function researchScopeOfTurn(search: WebSearchScope | null): ResearchScope | null {
  if (!search) return null;
  return search.organization ? researchScope(true, search.principalId) : { organization: false };
}

/** Both research routes of a server: the internal one, which starts a run,
 * and the person's own, which reads, stops and drops theirs. */
export function researchRoutes(deps: ResearchWiringDeps): { internal: InternalRouteHandler; person: RouteHandler } {
  return {
    internal: createResearchInternalRoutes({
      dataDir: deps.dataDir,
      scope: (capability) => researchScopeOfTurn(deps.searchScope(capability.threadId)),
      ownsThread: deps.ownsThread,
      confidential: deps.confidential,
      search: (capability) => ({
        // the engine's own search, recorded on the capability when the turn
        // was built: never also billed as a provider search
        native: capability.nativeWebSearch === true,
        search: (query) => {
          const scope = deps.searchScope(capability.threadId);
          return personWebSearch({
            config: () => (scope ? deps.searchConfig(scope) : null),
            ...(deps.refuseAddress ? { refuseAddress: deps.refuseAddress } : {}),
            ...(deps.fetch ? { fetch: deps.fetch } : {}),
          }, query, { count: RESEARCH_SEARCH_RESULTS });
        },
      }),
      propose: deps.proposePage,
    }),
    // their runs, never another person's and never an administrator's list
    person: createResearchRoutes({
      dataDir: deps.dataDir,
      scope: (auth) => researchScope(deps.organization(), deps.sessionPrincipal(auth)),
      delegated: deps.delegated,
    }),
  };
}
