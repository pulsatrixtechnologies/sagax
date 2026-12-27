// @ts-nocheck
/** The wait rows a bot's panel shows (#9815), the same waits on the routine
 * calendar (#9814), and the refresh when a wait starts or ends. Moved out of server/index.ts: only the wait ID and label
 * leave the server, and only for threads the viewer can read. The rows follow
 * the visibility rules of the thread rows, by the same helpers. */
import { DATA_DIR } from "../config.ts";
import { skillRunsDir, unfinishedRuns } from "../skills/skill-resume.ts";
import { BOT_TASKS_FRAME } from "../../shared/bot-task-list.ts";
export type Host = Record<string, any>;

/** The wait IDs and labels of one bot that the viewer may read. */
export function createBotWaitPanel(getHost: () => Host) {
  /** Whose panel shows a wait of this conversation, kept when it is read: a
   * deleted conversation no longer says whose it was. */
  const readers = new Map<string, string>();
  const personOf = (host: Host, bot: Record<string, any>, threadId: string) =>
    host.privateThreadOwner(host.store.taskByThread(bot.id, threadId), host.effectiveBotOwner(bot));

  /** Attach the wait manager's list-change hook: a wait starting or ending
   * refreshes only that bot's panel, for the person of that conversation.
   * The frame names its thread, so a stream judges it like any thread frame.
   * Call once, where the panel wires up. */
  function wire(): void {
    const host = getHost();
    host.botWaits.onListChange = (botId: string, threadId: string) => {
      const bot = host.store.bot(botId);
      if (!bot) return;
      const kept = readers.get(threadId);
      if (!host.botWaits.list(botId).some((wait: { threadId: string }) => wait.threadId === threadId)) readers.delete(threadId);
      const audience = host.directChatOf(botId, threadId) ? personOf(host, bot, threadId) : kept;
      // a deleted conversation whose waits nobody read: no panel to refresh
      if (audience === undefined) return;
      host.broadcast({ kind: BOT_TASKS_FRAME, botId, threadId, audience });
    };
  }

  /** The task list's and the calendar's rule for reading a bot's waits. */
  function mayUseBot(auth: { [key: string]: unknown }, botId: string): boolean {
    const host = getHost();
    const bot = host.store.bot(botId);
    if (!bot) return false;
    const viewerId = host.channelFilterViewerId(auth);
    if (!viewerId) return true;
    const viewer = host.authzViewerFromId(viewerId);
    return Boolean(viewer && host.canOnBot(viewer, "bot.use", host.botFacts(bot)));
  }

  /** The pending waits and check-backs of every bot the viewer may use (server/routes/calendar-calls.ts). */
  function calendarWaits(auth: { [key: string]: unknown }) {
    const { visibleWaits } = deps();
    return (getHost().botWaits.owners() as string[]).filter((botId) => mayUseBot(auth, botId))
      .flatMap((botId) => visibleWaits(auth, botId).map((wait: Record<string, any>) => {
        const due = wait.condition.kind === "time_reached";
        return { id: wait.id, botId, label: wait.label, kind: due ? "check_back" : "wait", at: due ? wait.condition.at : wait.expiresAt };
      }));
  }

  /** The deps visibleWaits of the task-list route (server/routes/bot-task-list.ts). */
  function deps() {
    return { visibleWork: (auth: Record<string, unknown>, botId: string) => {
      const host = getHost();
      const bot = host.store.bot(botId);
      const viewer = host.channelFilterViewerId(auth);
      if (!bot || (!viewer && host.IDENTITY.kind === "perspicax")) return [];
      const rows = unfinishedRuns(skillRunsDir(DATA_DIR, botId), viewer, Date.now())
        .map((run) => ({ ...run, threadId: run.threadId ?? bot.threadId }))
        .filter(({ threadId }) => host.directChatOf(botId, threadId) && host.botThreadReadable(bot, threadId, viewer));
      return host.delegatedRequest() ? host.scrubConfidentialThreads(rows, host.confidentialThreadIds()) : rows;
    }, visibleWaits: (auth: { [key: string]: unknown }, botId: string) => {
      const host = getHost();
      const bot = host.store.bot(botId);
      if (!bot) return [];
      const viewer = host.channelFilterViewerId(auth);
      // directChatOf: a wait outlives its deleted conversation until the next check
      const rows = host.botWaits.list(botId).filter(({ threadId }: { threadId: string }) =>
        host.directChatOf(botId, threadId) && host.botThreadReadable(bot, threadId, viewer));
      // On someone's behalf, a confidential thread is cut out here, while the
      // rows still name their thread: the route sends the ID and label only.
      const shown = host.delegatedRequest() ? host.scrubConfidentialThreads(rows, host.confidentialThreadIds()) : rows;
      for (const { threadId } of shown) readers.set(threadId, personOf(host, bot, threadId));
      return shown;
    } };
  }

  return { wire, deps, mayUseBot, calendarWaits };
}
