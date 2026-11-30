// #5949: the rows of a batch of threads in the transcript database, inside
// the caller's transaction (deleteThreads in message-db.ts).
//
// Every statement is a lookup on an index. A thread's idempotency receipts
// (digest.append, digest.files, hook.ingest, compaction.append) are keyed
// "<thread>:<turn>...", but the table's key is (kind, key): a range on `key`
// alone read the whole table, once per thread. Deleting a bot with thousands
// of conversations on a server with a long history held the event loop for
// minutes that way. The range is now taken one kind at a time on the primary
// key, and the kinds themselves are found by stepping the same index.
import type { DatabaseSync } from "node:sqlite";

import { isOneSegment, UnsafeIdPathError } from "../store-id.ts";

/** Each of these tables holds a thread's rows under `thread_id` (its key or an index on it). */
const THREAD_TABLES = ["chat_followups", "messages", "thread_state", "thread_reads", "thread_keys"] as const;
/** A thread's receipts of one kind: a range of the primary key (kind, key). */
const THREAD_RECEIPTS_DELETE = "DELETE FROM command_receipts WHERE kind = ? AND key >= ? AND key < ?";

/** Every receipt kind present, one step of the primary key each: never a scan of the table. */
export function receiptKinds(db: DatabaseSync): string[] {
  const step = (from: "kind >= ?" | "kind > ?") => db.prepare(`SELECT kind FROM command_receipts WHERE ${from} ORDER BY kind LIMIT 1`);
  const next = step("kind > ?");
  const kinds: string[] = [];
  for (let row = step("kind >= ?").get("") as { kind: string } | undefined; row; row = next.get(row.kind) as { kind: string } | undefined) kinds.push(row.kind);
  return kinds;
}

/** Delete these threads' rows: messages (their search rows go with them, by
 * trigger), follow-ups, active leaf, read positions, key binding, and their
 * receipts keyed "<thread>:...". A key range, so no other thread's id matches;
 * an empty id, or one with a separator, throws before any row goes. */
export function deleteThreadRows(db: DatabaseSync, threadIds: readonly string[]): void {
  if (!threadIds.every(isOneSegment)) throw new UnsafeIdPathError();
  if (!threadIds.length) return;
  const tables = THREAD_TABLES.map((table) => db.prepare(`DELETE FROM ${table} WHERE thread_id = ?`));
  const receipts = db.prepare(THREAD_RECEIPTS_DELETE);
  const kinds = receiptKinds(db);
  for (const threadId of threadIds) {
    for (const statement of tables) statement.run(threadId);
    for (const kind of kinds) receipts.run(kind, `${threadId}:`, `${threadId};`);
  }
}
