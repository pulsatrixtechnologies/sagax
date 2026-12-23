// @ts-nocheck
/** The parallel tasks slot helpers (parallelStops, pendingParallelTask,
 * parallelSlotFree, parallelTaskBlocked, patchParallelCard). Pure move from
 * server/index.ts (issue #5799, lot L2). */
import { hasQueuedSteeredMessages, steerDispatching } from "../turns/steer-queue.ts";
import { parallelBlocked, parallelKey, parallelPending } from "../parallel-tasks.ts";
import { botMaxParallelPerPerson } from "../bots/bot-runtime-settings.ts";
export type Host = Record<string, any>;

export function createParallelTaskSlots(getHost: () => Host): any {
  const host = getHost;
  // ── parallel tasks (shared/parallel-tasks.ts, server/parallel-tasks.ts) ──
  // A request sent while the conversation is busy can run as its own task: a
  // thread of the same bot, linked to the conversation, whose first turn's
  // result is posted back there as a reply to the request.

  /** Parallel tasks stopped by a person before their result was posted. */
  const parallelStops = new Set<string>();

  /** The parallel task of a thread still owed a result, with its bot. */
  function pendingParallelTask(threadId: string): { bot: BotRecord; task: TaskRecord } | null {
    const bot = host().store.botByThread(threadId);
    const task = bot ? host().store.taskByThread(bot.id, threadId) : undefined;
    return bot && task && parallelPending(task) ? { bot, task } : null;
  }

  /** A pending parallel task's person has a free slot: one of their tasks is
   * not running, holds no turn in preparation, and is not queued. The
   * person's own words always have an answer (#6627): a slot left free by a
   * stop they made counts as free even while their stopped task still waits
   * to settle as stopped. The turn in preparation counts too: a task the
   * drain has taken out of the queue is neither busy nor queued while its
   * startTurn prepares, and reading that window as free started the next
   * waiting task of the same sweep beside it, over the limit (#6831). */
  function parallelSlotFree(botId: string, principalId: string | undefined): boolean {
    const key = principalId ?? "";
    return host().store.tasks(botId).some((task) => task.parallelOf && parallelKey(task.parallelOf) === key
      && !host().threadBusy(botId, task.threadId) && !steerDispatching(task.threadId)
      && !hasQueuedSteeredMessages(botId, task.threadId));
  }

  /** A waiting parallel task holds its slot until its person has one free. */
  function parallelTaskBlocked(botId: string, threadId: string): boolean {
    const task = host().store.taskByThread(botId, threadId);
    if (!task?.parallelOf) return false;
    if (parallelSlotFree(botId, task.parallelOf.principalId)) return false;
    return parallelBlocked({
      task, tasks: host().store.tasks(botId), limit: botMaxParallelPerPerson(host().store.bot(botId), host().cfg),
      // As in admission, a pending task has its slot as soon as it leaves the
      // queue, including the gap before the driver marks its thread busy.
      busy: (id) => host().threadBusy(botId, id) || !hasQueuedSteeredMessages(botId, id),
    });
  }

  function patchParallelCard(parentThreadId: string, cardId: string | undefined, patch: Partial<ParallelTaskRef>) {
    if (!cardId) return;
    const card = host().store.messagesFor(parentThreadId).find((message) => message.id === cardId);
    if (!card?.parallelTask) return;
    host().store.patchMessage(parentThreadId, cardId, { parallelTask: { ...card.parallelTask, ...patch } });
  }
  return { parallelStops, pendingParallelTask, parallelSlotFree, parallelTaskBlocked, patchParallelCard };
}