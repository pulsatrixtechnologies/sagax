// @ts-nocheck
/** interruptAllDirectThreads (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createInterruptAllDirectThreads(getHost: () => Host): any {
/** Stop every turn of a bot. `cause` (M-20261129-059): the server stops them
 * for a reason of its own (a settings change), not a person's Stop, so each
 * stopped conversation says it in a failed-turn row, the one error surface the
 * app and await_turn read: a stop never ends a turn with an empty answer. */
async function interruptAllDirectThreads(botId: string, cause?: string): Promise<void> {
  const host = getHost();
  // Every thread with a turn, or with a root the runtime still owes a turn
  // (parked on cards, queued on a seat, waiting on teammates).
  const coordinated = host.coordinator.activeDirectThreads();
  const threads = host.store.tasks(botId).filter((task) => task.busy || host.directTurnDispatchClaims.has(task.threadId) || coordinated.has(task.threadId));
  // A requester reading the turn's outcome hears the same words, whichever
  // settles first, the turn's own end or this teardown.
  if (cause) for (const task of threads) host.turnStops.stopping(task.threadId, host.liveTurnByThread.get(task.threadId), cause);
  // Revoke every sibling before yielding to any provider teardown.
  for (const task of threads) {
    host.cancelDirectTurnDispatch(botId, task.threadId);
    host.revokeInternalCapabilitiesForThread(task.threadId);
  }
  await Promise.all(threads.map((task) => host.interruptDirectThread(botId, task.threadId)));
  if (!cause) return;
  for (const task of threads) {
    if (host.store.taskByThread(botId, task.threadId)) {
      host.store.appendMessage(task.threadId, { role: "bot", kind: "activity", tool: host.failedTurnTool(cause) });
    }
  }
}
  return interruptAllDirectThreads;
}
