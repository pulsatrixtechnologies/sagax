// @ts-nocheck
/** interruptHeldMember: stopping a held room member's running turn, out of
 * server/index.ts. The store, the speaker map and the stop come in as deps. */
export type Host = Record<string, any>;

export function createInterruptHeldMember(getHost: () => Host): any {
  async function interruptHeldMember(groupId: string, botId: string): Promise<void> {
    const host = getHost();
    const store = host.store;
    const group = store.group(groupId);
    const bot = store.bot(botId);
    if (!group || !bot) return;
    for (const threadId of roomThreadIds(store, group)) {
      // The same resolution the room's own Stop uses (server/index-leaves/
      // stopGroupThreads.ts): the live speaker, else the busy bot on the
      // channel's main thread. A hold that reads only the speaker map can
      // miss the member's running turn when no entry names it, and stop
      // nothing in silence.
      const speaker = host.groupSpeakers.get(threadId);
      const working = (speaker?.botId ?? (threadId === group.threadId ? group.busyBotId : undefined)) === botId;
      if (!working) continue;
      await host.runningTurnInstance(bot, threadId)?.adapter.interruptTurn(threadId).catch(host.reportBackgroundError);
      host.closeOpenApprovals(threadId);
    }
  }
  return interruptHeldMember;
}

function roomThreadIds(store: any, group: any): string[] {
  return [...new Set([group.threadId, ...(group.dm ? [] : store.groupTasks(group.id).map((task: { threadId: string }) => task.threadId))])];
}