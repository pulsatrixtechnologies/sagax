// @ts-nocheck
/** The research of this server (deep research lot 2): its two routes and the
 * stores they need, each reached through the one existing path. Pure move
 * from server/index.ts. The host deps are the data folder, whether this is an
 * organization server, and the person a signed-in session is. */
export type Host = Record<string, any>;

export function createResearchLeaves(getHost: () => Host, dataDir: any, identity: any, sessionPrincipal: any): any {
  const researchHost = () => ({ dataDir, organization: identity.kind === "perspicax", sessionPrincipal });
  void researchHost;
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
  // The two routes the server root pushes: start_research behind the internal
  // route, and the person's own list, read, stop and drop. Built once, when
  // the server root binds them.
  const routes = getHost().researchHostRoutes(researchHost, stores);
  return { internal: routes.internal, person: routes.person };
}
