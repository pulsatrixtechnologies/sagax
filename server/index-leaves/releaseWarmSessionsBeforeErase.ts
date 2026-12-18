// Deleting a bot removes its workspace directory. A room turn uses that
// directory as its working directory and the process stays warm after the
// turn. Windows will not remove a directory a live process is still using.
// Forget the idle entry first, so a later expiry cannot release the same
// process without waiting, then wait until the process has exited.

interface WarmBot {
  id: string;
  threadId?: string;
  modelSelection?: { instanceId?: string };
}

interface WarmThread {
  threadId?: string;
}

interface WarmGroup {
  id: string;
  threadId?: string;
  memberIds?: readonly string[];
}

export interface WarmReleaseHost {
  store: {
    tasks: (botId: string) => readonly WarmThread[];
    groups: readonly WarmGroup[];
    groupTasks: (groupId: string) => readonly WarmThread[];
    botByThread: (threadId: string) => WarmBot | null | undefined;
    projectBotForTask: (botId: string, threadId: string) => WarmBot | null | undefined;
  };
  registry: {
    get: (instanceId: string) => { adapter?: { releaseWarmSession?: (threadId: string) => void | Promise<void> } } | undefined;
  };
  idleEngines?: { forget: (threadId: string) => void };
}

function threadIds(host: WarmReleaseHost, bot: WarmBot): string[] {
  const ids = new Set<string>();
  if (bot.threadId) ids.add(bot.threadId);
  for (const task of host.store.tasks(bot.id)) if (task.threadId) ids.add(task.threadId);
  for (const group of host.store.groups) {
    if (!group.memberIds?.includes(bot.id)) continue;
    if (group.threadId) ids.add(group.threadId);
    for (const task of host.store.groupTasks(group.id)) if (task.threadId) ids.add(task.threadId);
  }
  return [...ids];
}

/** Wait until this bot's warm processes, including a room it belongs to, have exited. */
export async function releaseWarmSessionsBeforeErase(host: WarmReleaseHost, bot: WarmBot): Promise<void> {
  const ids = threadIds(host, bot);
  for (const threadId of ids) host.idleEngines?.forget(threadId);
  await Promise.all(ids.map(async (threadId) => {
    const speaker = host.store.botByThread(threadId);
    const live = speaker ? (host.store.projectBotForTask(speaker.id, threadId) ?? speaker) : bot;
    const instanceId = live.modelSelection?.instanceId;
    if (!instanceId) return;
    await host.registry.get(instanceId)?.adapter?.releaseWarmSession?.(threadId);
  }));
}
