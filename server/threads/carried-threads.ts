import type { TaskRecord } from "../store-records.ts";

/** What stands for a deleted conversation in the record of what another one
 * was told of: nobody can open it, and its id is not kept. */
export const DELETED_THREAD = "deleted";

/** Takes the ids of deleted conversations out of every such record.
 * `write` runs each change, with the conversation it changes. */
export function forgetDeletedCarried(
  bots: ReadonlyArray<{ tasks?: TaskRecord[] }>,
  gone: { has(threadId: string): boolean },
  write: (task: TaskRecord, change: () => void) => void,
): void {
  const without = (threads: readonly string[]) => [...new Set(threads.map((id) => gone.has(id) ? DELETED_THREAD : id))];
  const names = (threads?: readonly string[]) => threads?.some((id) => gone.has(id)) === true;
  for (const bot of bots) for (const task of bot.tasks ?? []) {
    if (!names(task.carriedThreads) && !names(task.carriedEarlier?.threads)) continue;
    write(task, () => {
      if (task.carriedThreads) task.carriedThreads = without(task.carriedThreads);
      if (task.carriedEarlier) task.carriedEarlier = { ...task.carriedEarlier, threads: without(task.carriedEarlier.threads) };
    });
  }
}

/** The record with these conversations added, or null when it says nothing
 * new. Written once empty too, so a thread with a session is known to carry
 * nothing. One of a session of before the record stays unknown: what that
 * session took in is not known. */
export function withCarried(task: TaskRecord, carried: Iterable<string>): string[] | null {
  if (task.carriedThreads === undefined && (Object.keys(task.resumeCursors ?? {}).length > 0 || (task.engineSessions?.length ?? 0) > 0)) return null;
  const known = new Set(task.carriedThreads ?? []);
  const before = task.carriedThreads === undefined ? -1 : known.size;
  for (const id of carried) if (id && id !== task.threadId) known.add(id);
  return known.size === before ? null : [...known];
}

/** The sessions of a conversation are forgotten: what they drew on goes to
 * its earlier record, dated now. One whose words the last session was given
 * again is dated again too. `held`: it had a session. */
export function setCarriedAside(task: TaskRecord, held: boolean): void {
  const earlier = task.carriedEarlier;
  if (task.carriedThreads?.length || (earlier && !earlier.leftOut)) {
    task.carriedEarlier = { until: Date.now(), threads: [...new Set([...earlier?.threads ?? [], ...task.carriedThreads ?? []])] };
  }
  delete task.carriedThreads;
  // a session that took in a confidential thread while its turn ran is
  // rebuilt even when no cursor of it was kept
  if (held || task.forgetSessionsAtNextTurn) task.rewound = true;
  delete task.forgetSessionsAtNextTurn;
}

export function earlierLeftOut({ until, threads }: NonNullable<TaskRecord["carriedEarlier"]>, leftOut: boolean): NonNullable<TaskRecord["carriedEarlier"]> {
  return { until, threads, ...(leftOut ? { leftOut: true as const } : {}) };
}
