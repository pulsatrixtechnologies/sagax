// @ts-nocheck
/** The research of this server (deep research lot 2): its two routes, the
 * stores they need and the person's records, each through the one existing
 * path. The host deps are the data folder, whether this is an organization
 * server, and the person a signed-in session is. */
export type Host = Record<string, any>;

import { researchHostRoutes } from "../research/wiring.ts";
import { wirePersonMemoryRecords } from "./personMemoryRecords.ts";

export function createResearchLeaves(getHost: () => Host, researchHost: () => any): any {
  const stores = () => {
    const host = getHost();
    const conversationPerson = (botId, threadId) => {
      const owning = host.store.botByThread(threadId) ?? host.store.bot(botId);
      return owning ? host.pageOwnerFor(host.store.taskByThread(owning.id, threadId), host.effectiveBotOwner(owning)) || null : null;
    };
    return {
      webSearchStore: host.webSearchStore,
      searchScope: (threadId) => host.webSearchScopeForThread(threadId),
      conversationPerson,
      ownsThread: (botId, threadId) => Boolean(host.connectorThread(botId, threadId)),
      proposePage: ({ ownerId, botId, threadId, pageId, title, content }) => {
        const proposed = host.publishedPages.propose({
          ...(ownerId ? { ownerId } : {}),
          ...(pageId ? { pageId } : {}),
          botId,
          threadId,
          title,
          kind: "markdown",
          content
        });
        return proposed.ok
          ? { ok: true, pageId: proposed.page.id, version: proposed.version.n }
          : { ok: false, status: proposed.status, error: proposed.error };
      }
    };
  };
  const routes = researchHostRoutes(researchHost, stores);
  // The person's Memory in records (server/person-memory/) joins the internal
  // routes through the one existing path.
  const records = () => wirePersonMemoryRecords(getHost, (threadId, auth) => getHost().libraryThreadFiles(threadId, auth), {
    issuer: getHost().IDENTITY.kind === "perspicax" ? getHost().IDENTITY.issuer : "", linked: () => Boolean(getHost().perspicaxDirectory?.linkBearer()), client: getHost().memoryNotesClient, mirror: getHost().consoleMemoryMirror.mirror,
  });
  // wirePersonMemoryRecords returns the records function and pushes the routes.
  void records();
  return { internal: routes.internal, person: routes.person };
}
