// @ts-nocheck
/** sweepTemporaryAgents (#1388). Pure move from server/index.ts. */
import { expired as temporaryExpired, purgeDue as temporaryPurgeDue } from "../temporary-agents.ts";
import { finishBotResourceDeletion } from "../bots/bot-deletion-resources.ts";
export type Host = Record<string, any>;

export function createSweepTemporaryAgents(getHost: () => Host): any {
// #5949: one sweep at a time. A purge erases its bot's conversations a slice
// at a time, so a sweep can outlast the interval; the next one waits its turn
// instead of deleting a second bot alongside. Not for ever: a sweep still
// running after SWEEP_HOLD_MS (a wait inside a deletion that never ends) is
// reported once and the next pass starts without it, leaving it the bot it
// holds, so the purge, the archive and the resume never stop for good.
const SWEEP_HOLD_MS = 15 * 60_000;
type Pass = { done: Promise<void>; startedAt: number; botId: string | null };
let running: Pass | null = null;
/** Bots a sweep that was left behind is still deleting: no later pass starts a second deletion of one. */
const heldByLate = new Set<string>();
function sweepTemporaryAgents(now = Date.now()): Promise<void> {
  if (running && Date.now() - running.startedAt < SWEEP_HOLD_MS) return running.done;
  if (running) {
    const late = running;
    console.warn(`[bots] a temporary-bot sweep has run for over ${Math.round(SWEEP_HOLD_MS / 60_000)} minutes${late.botId ? ` on bot ${late.botId}` : ""}: the next sweeps go on without it`);
    if (late.botId) heldByLate.add(late.botId);
    const held = late.botId;
    void late.done.catch(() => undefined).finally(() => { if (held) heldByLate.delete(held); });
  }
  const pass: Pass = { done: Promise.resolve(), startedAt: Date.now(), botId: null };
  pass.done = sweep(now, pass).finally(() => { if (running === pass) running = null; });
  running = pass;
  return pass.done;
}
async function sweep(now: number, pass: Pass) {
  const host = getHost();
  const { archiveMark } = host;

  // #5949: first, the bot deletions a stop interrupted (a crash, a deploy
  // that stopped the process mid-way): 30 seconds after a start, then on
  // every sweep until none is left.
  const resumed = await host.store.resumeBotDeletions((id, session) => finishBotResourceDeletion(host, id, session)).catch((error) => {
    console.warn(`[bots] could not finish an interrupted bot deletion: ${error instanceof Error ? error.message : String(error)}`);
    return 0;
  });
  if (resumed) console.log(`[bots] finished ${resumed} bot deletion(s) a stop had interrupted`);
  await host.store.sweepOrphanTranscripts(now).catch((error) => {
    console.warn(`[bots] could not sweep orphan transcripts: ${error instanceof Error ? error.message : String(error)}`);
  });
  // A copy: a purge removes bots from the list while it is walked, one bot at
  // a time (each deletion is awaited before the next starts).
  for (const bot of host.store.bots.slice()) {
    if (running !== pass) break; // left behind: a later pass has the rest
    const temporary = bot.temporary;
    if (!temporary) continue;
    if (temporaryPurgeDue(temporary, now)) {
      if (heldByLate.has(bot.id)) continue;
      pass.botId = bot.id;
      const result = await host.deleteBotWithLifecycle(bot.id).catch((error) => {
        console.warn(`[temporary-agents] could not delete ${bot.id}: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      });
      pass.botId = null;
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
