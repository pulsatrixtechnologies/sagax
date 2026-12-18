// @ts-nocheck
/** Who may export a bot as a zip, and which of its conversations each
 * person's export holds (D-20261210-004, server/bots/bot-zip-reader.ts).
 * `mayExport` is a pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createBotZipAccess(getHost: () => Host): any {
  /** The owner, a person who manages the bot, or an organization admin. */
  function mayExport(auth: RequestAuth, botId: string): boolean {
    const host = getHost();
    const bot = host.store.bot(botId);
    if (!bot) return false;
    const level = host.viewerBotLevel(auth, bot);
    return level === "owner" || level === "manage" || host.orgAdminCaller(auth);
  }
  /** The conversations of the bot this viewer may read: botThreadReadable,
   * the one verdict the request pipeline and every transcript route ask
   * (the thread's own person, while they hold bot.use). Owning the bot, a
   * manage level or an administrator's role opens nobody else's. */
  function readsAs(botId: string, viewerId: string | undefined): (threadId: string) => boolean {
    const host = getHost();
    const bot = host.store.bot(botId);
    return (threadId) => Boolean(bot) && host.botThreadReadable(bot, threadId, viewerId, "thread.read");
  }
  /** GET /api/bots/:id/export.zip: the viewer of the request being served,
   * the one its thread read check judged (no viewer: the operator of a
   * server with one person, who reads every thread). */
  function reads(_auth: RequestAuth, botId: string): (threadId: string) => boolean {
    return readsAs(botId, getHost().scopedThreadViewer());
  }
  /** The console's package download names its person; without one, no conversation. */
  function readsAsPerson(botId: string, principalId: string): (threadId: string) => boolean {
    return principalId?.trim() ? readsAs(botId, principalId) : () => false;
  }
  /** A project (projects/<id>/ and its folder) goes only in its person's
   * export, the bot's owner's (M-20261216-012, bots-core-projects.ts
   * isProjectPerson); an admin's or a manager's export has none. */
  function projectsAs(botId: string, viewerId: string | undefined): boolean {
    const host = getHost();
    const bot = host.store.bot(botId);
    const person = (viewerId ?? host.localPrincipalId() ?? "").trim().toLowerCase();
    return Boolean(bot) && Boolean(person) && person === host.effectiveBotOwner(bot).trim().toLowerCase();
  }
  function projects(_auth: RequestAuth, botId: string): boolean {
    return projectsAs(botId, getHost().scopedThreadViewer());
  }
  function projectsAsPerson(botId: string, principalId: string): boolean {
    return Boolean(principalId?.trim()) && projectsAs(botId, principalId);
  }
  return { mayExport, reads, readsAsPerson, projects, projectsAsPerson };
}
