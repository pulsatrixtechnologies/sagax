// @ts-nocheck
/** pageOwnerActive (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createPageOwnerActive(getHost: () => Host): (page: { ownerId?: string; botId: string; threadId: string; conversationOnly?: true }) => boolean {
function pageOwnerActive(page: { ownerId?: string; botId: string; threadId: string; conversationOnly?: true }): boolean {
  const host = getHost();

  const bot = page.conversationOnly ? host.store.bot(page.botId) : undefined;
  if (page.conversationOnly && (!bot || !host.store.taskByThread(bot.id, page.threadId))) return false;
  if (host.IDENTITY.kind !== "perspicax") return true;
  if (!page.ownerId) return !page.conversationOnly;
  const person = host.principals.byId(page.ownerId);
  if (!person || person.disabledAt !== undefined || person.consoleDisabled) return false;
  return !bot || host.botThreadReadable(bot, page.threadId, page.ownerId);

}
  return pageOwnerActive;
}
