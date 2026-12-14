// Whose conversations a bot export holds (D-20261210-004).
//
// A thread of a bot is one person's (server/threads/thread-privacy.ts), and
// sharing a bot, an edit or manage level and an administrator's role never
// open anyone else's. An export follows the same rule: it holds only the
// conversations the person who exports may read, by the one verdict every
// transcript route asks (botThreadReadable in server/index.ts, the request
// pipeline's thread read check); the caller hands that verdict in as `reads`.
// The owner of a shared bot gets their own conversations, a person with the
// manage level theirs, an administrator theirs. Everything that is a
// conversation's goes with it: its messages, its work folder, its record in
// the list of threads, the attachments only it names, the files staged for
// it in the bot's inbox, and its id wherever the package would name it.
//
// No verdict (a server with one person, the operator's own tools): every
// thread, as before.
import type { TaskRecord } from "../store.ts";

/** Whether the person the export is made for may read this thread of the bot. */
export type ThreadReads = (threadId: string) => boolean;

export const READS_EVERY_THREAD: ThreadReads = () => true;

/** The threads an export with conversations holds. A confidential thread
 * (server/threads/confidential-threads.ts) never leaves in an export,
 * whoever asks: not its messages, its files, nor its record. */
export function exportedTasks(tasks: readonly TaskRecord[], reads: ThreadReads): TaskRecord[] {
  return tasks.filter((task) => task.confidential !== true && reads(task.threadId));
}

/** The files of the bot's desk that are a conversation's own: the ones the
 * server staged in its inbox for a send of that conversation
 * (TaskRecord.stagedFiles, `inbox/<sender>/<name>`). Returns the test the
 * desk walk skips by: a file staged only for conversations the export
 * leaves out. One a conversation the person reads also names stays. */
export function stagedForOthers(tasks: readonly TaskRecord[], reads: ThreadReads): (rel: string) => boolean {
  const theirs = new Set<string>();
  const others = new Set<string>();
  for (const task of tasks) {
    const into = reads(task.threadId) ? theirs : others;
    for (const path of task.stagedFiles ?? []) if (path.startsWith("inbox/")) into.add(path);
  }
  return (rel) => others.has(rel) && !theirs.has(rel);
}
