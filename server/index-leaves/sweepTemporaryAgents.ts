// @ts-nocheck
/** sweepTemporaryAgents (#1388). Pure move from server/index.ts. */
import { expired as temporaryExpired, purgeDue as temporaryPurgeDue } from "../temporary-agents.ts";
export type Host = Record<string, any>;

export function createSweepTemporaryAgents(getHost: () => Host): any {
// #5949: one sweep at a time. A purge erases its bot's conversations a slice
// at a time, so a sweep can outlast the interval; the next one waits its turn
// instead of deleting a second bot alongside.
let running: Promise<void> | null = null;
function sweepTemporaryAgents(now = Date.now()): Promise<void> {
  running ??= sweep(now).finally(() => { running = null; });
  return running;
}
async function sweep(now: number) {
  const host = getHost();
  const { archiveMark } = host;

  // #5949: first, the bot deletions a stop interrupted (a crash, a deploy
  // that stopped the process mid-way): 30 seconds after a start, then on
  // every sweep until none is left.
  const resumed = await host.store.resumeBotDeletions().catch((error) => {
    console.warn(`[bots] could not finish an interrupted bot deletion: ${error instanceof Error ? error.message : String(error)}`);
    return 0;
  });
  if (resumed) console.log(`[bots] finished ${resumed} bot deletion(s) a stop had interrupted`);
  // A copy: a purge removes bots from the list while it is walked, one bot at
  // a time (each deletion is awaited before the next starts).
  for (const bot of host.store.bots.slice()) {
    const temporary = bot.temporary;
    if (!temporary) continue;
    if (temporaryPurgeDue(temporary, now)) {
      const result = await host.deleteBotWithLifecycle(bot.id).catch((error) => {
        console.warn(`[temporary-agents] could not delete ${bot.id}: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      });
      if (result?.status === 200) host.temporaryAudit("agents.temporary.purged", bot, { archivedAt: temporary.archived?.at ?? null });
      continue;
    }
    if (bot.busy || host.store.tasks(bot.id).some((task) => host.threadBusy(bot.id, task.threadId))) continue;
    if (temporaryExpired(temporary, host.botLastActivity(bot), now)) {
      const archived = archiveMark({ kind: "system" }, "expired", now);
      host.store.setBotTemporary(bot.id, { ...temporary, archived });
      host.temporaryAudit("agents.temporary.expired", bot, { idleHours: temporary.idleHours, purgeAt: archived.purgeAt });
    }
  }

}
  return sweepTemporaryAgents;
}
