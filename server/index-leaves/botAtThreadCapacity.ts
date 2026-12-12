// @ts-nocheck
/** botAtThreadCapacity (#1388). Pure move from server/index.ts. */
import { botMaxConcurrentThreads } from "../bots/bot-runtime-settings.ts";
import { heavyAgentThreads } from "../heavy-team.ts";
import { steerDispatching } from "../turns/steer-queue.ts";
import { listedRun } from "../routines/routine-lookup.ts";
export type Host = Record<string, any>;

export function createBotAtThreadCapacity(getHost: () => Host): any {
function botAtThreadCapacity(botId: string, personThreadId?: string, opts?: { excludeProactive?: boolean }) {
  const host = getHost();

  // Setup/dispatch reservations still occupy a slot even if an early
  // completion event has already cleared the stored busy flag. A thread
  // whose drained words are committed to a turn in preparation holds its
  // slot for the same reason (#6785): startTurn claims one only after its
  // prepare, and a drain reading the capacity in that window would admit
  // one turn too many.
  // 2026-11-01: routine dispatch ignores proactive wake threads so wakes
  // never block the person's routines (separate lane).
  const busyThreads = host.store.tasks(botId).filter((task) => {
    const busy = host.threadBusy(botId, task.threadId);
    // The thread in preparation holds its slot — unless it is the very
    // thread being asked whether it has one: its own turn must not find
    // itself already filling it.
    const preparing = !busy && steerDispatching(task.threadId) && task.threadId !== personThreadId;
    if (!busy && !preparing) return false;
    // #4901: a Heavy turn's agents are that turn's own work, not parallel threads of the person's
    if (heavyAgentThreads.has(task.threadId)) return false;
    if (opts?.excludeProactive && task.routineRunId && host.routines) {
      const run = listedRun(host.routines, task.routineRunId);
      if (run?.proactive) return false;
    }
    return true;
  }).length;
  return host.atThreadCapacity({
    threadId: personThreadId,
    mainThreadId: personThreadId ? host.botMainThread(botId) : undefined,
    busyThreads,
    max: botMaxConcurrentThreads(host.store.bot(botId), host.cfg)
  });

}
  return botAtThreadCapacity;
}
