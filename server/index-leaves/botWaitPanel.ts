// @ts-nocheck
/** The wait rows a bot's panel shows and the refresh when a wait starts or
 * ends (#9815). Moved out of server/index.ts: only the wait ID and label
 * leave the server, and only for threads the viewer can read. */
export type Host = Record<string, any>;

/** The wait IDs and labels of one bot that the viewer may read. */
export function createBotWaitPanel(getHost: () => Host) {
  /** Attach the wait manager's list-change hook: a wait starting or ending
   * refreshes only that bot's panel. Call once, where the panel wires up. */
  function wire(): void {
    const host = getHost();
    host.botWaits.onListChange = (botId: string, threadId: string) => {
      const bot = host.store.bot(botId);
      if (!bot) return;
      const audience = host.privateThreadOwner(host.store.taskByThread(botId, threadId), host.effectiveBotOwner(bot));
      host.broadcast({ kind: "bot.tasks", botId, audience });
    };
  }

  /** The deps visibleWaits of the task-list route (server/routes/bot-task-list.ts). */
  function deps() {
    return { visibleWaits: (auth: { [key: string]: unknown }, botId: string) => {
      const host = getHost();
      const bot = host.store.bot(botId);
      const viewer = host.channelFilterViewerId(auth);
      return bot ? host.botWaits.list(botId).filter(({ threadId }: { threadId: string }) => host.botThreadReadable(bot, threadId, viewer)) : [];
    } };
  }

  return { wire, deps };
}