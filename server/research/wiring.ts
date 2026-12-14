// The research wiring (deep research lot 2), kept out of the server root so
// server/index.ts stays the size it is: one place builds the deps the internal
// route and the person's routes take, each dep bound to the one existing path
// it needs (the run store, the web search store, the page store).
import { createResearchRoutes, type ResearchRouteDeps } from "../routes/research.ts";
import { createResearchInternalRoutes, type ResearchInternalDeps } from "../routes/research-internal.ts";
import type { InternalCapabilityView, InternalRouteHandler } from "../routes/internal-route.ts";
import type { RouteHandler } from "../routes/table.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { researchScope } from "./store.ts";
import type { ResearchSearcher } from "./research.ts";
import type { WebSearchScope, WebSearchStore } from "../web-search/store.ts";

/** What only this server can give a research: its data folder, whether it is
 * an organization one, its conversation and page stores, and the person a
 * signed-in session is. */
export interface ResearchHostDeps {
  dataDir: string;
  organization: boolean;
  sessionPrincipal(auth: RequestAuth): string | null;
}

export interface ResearchWiringDeps extends ResearchHostDeps {
  /** An organization server keeps a run under the person who started it. */
  organization: boolean;
  /** The person a conversation belongs to: its recorded owner, else the bot's
   * owner. The same verdict the page store takes, so the run and its private
   * page are that person's and no other person's. */
  conversationPerson(botId: string, threadId: string): string | null;
  /** Whether this bot's conversation store holds this thread. */
  ownsThread(botId: string, threadId: string): boolean;
  /** The web search scope of a conversation (the sealed store, one per person
   * on an organization server). */
  searchScope(threadId: string): WebSearchScope | null;
  webSearchStore: WebSearchStore;
  /** The private first version of the report, as a page. Only the internal
   * route starts one, so only it needs this. */
  proposePage: ResearchProposePage;
}

/** Whose research a turn on this conversation makes: the person the page
 * store takes for it, its recorded person else the bot's owner. Null when the
 * conversation names nobody. The server root passes it in, because only it
 * holds the conversation store and the page store. */
export type ResearchPerson = ResearchInternalDeps["person"];

/** The report page: a new private version of the run's page, or its first.
 * The server root passes it in for the same reason. */
export type ResearchProposePage = ResearchInternalDeps["propose"];

/** How a research on a turn searches: the engine's own web search when the
 * turn's capability says so (never also billed as a provider search), else
 * this person's saved provider from the sealed store, the one sagax_web_search
 * uses with the same scope. */
export function researchSearcherFor(deps: ResearchWiringDeps, capability: InternalCapabilityView): ResearchSearcher {
  const scope = deps.searchScope(capability.threadId);
  return { native: capability.nativeWebSearch === true, config: () => (scope ? deps.webSearchStore.config(scope) : null) };
}

/** The deps of POST /api/internal/research. */
export function researchInternalDeps(deps: ResearchWiringDeps): ResearchInternalDeps {
  return {
    dataDir: () => deps.dataDir,
    organization: () => deps.organization,
    person: (botId, threadId) => deps.conversationPerson(botId, threadId),
    ownsThread: (botId, threadId) => deps.ownsThread(botId, threadId),
    search: (capability) => researchSearcherFor(deps, capability),
    propose: deps.proposePage,
  };
}

/** Both research routes of this server: the internal one, which starts a run,
 * and the person's own, which reads, stops and drops theirs. The server root
 * gives the host deps and the store deps it alone holds. */
export function researchHostRoutes(
  host: () => ResearchHostDeps,
  stores: () => Omit<ResearchWiringDeps, keyof ResearchHostDeps>,
): { internal: InternalRouteHandler; person: RouteHandler[] } {
  const deps = { ...host(), ...stores() };
  return { internal: researchInternalRoute(deps), person: [createResearchRoutes(researchRouteDeps(deps))] };
}

/** What the two research routes are on a server: built once, from the host
 * deps and the store deps that server gives. */
export function researchRoutePair(host: () => ResearchHostDeps, stores: () => Omit<ResearchWiringDeps, keyof ResearchHostDeps>) {
  return researchHostRoutes(host, stores);
}

/** The deps of the person's own research routes: their runs, never another
 * person's and never an administrator's list. */
export function researchRouteDeps(deps: Omit<ResearchWiringDeps, "ownsThread" | "searchScope" | "webSearchStore" | "proposePage">): ResearchRouteDeps {
  return {
    dataDir: () => deps.dataDir,
    scope: (auth) => researchScope(deps.organization, deps.sessionPrincipal(auth)),
  };
}

/** The internal route, with the conversation's person and the report page
 * bound by the server root, which holds the conversation store and the page
 * store. Both are the one existing path each: pageOwnerFor for the person,
 * the page store propose_page already uses for the page. */
export function researchInternalRoute(deps: ResearchWiringDeps): InternalRouteHandler {
  return createResearchInternalRoutes(researchInternalDeps(deps));
}

export { createResearchRoutes };