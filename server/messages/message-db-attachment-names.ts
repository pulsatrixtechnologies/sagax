// Which conversations name a stored upload (server/messages/message-db.ts
// threadsReferencing). Asking SQLite once per name — `instr(json, ?) > 0` over
// every row of messages — is a full read of messages.db per name, on the
// server's own thread: the attachment-in-use checks and the hand-off file drop
// ask it once per file, per turn. This index answers the same question from
// memory, without reading a row.
//
// An upload is only ever stored as `${uuid}${extension}`, so every name these
// queries ask for has one shape: a lowercase uuid with an extension. Only that
// shape is answered here; anything else takes the SQL scan, which is the answer
// `instr` gives. Exactness: a name is recorded where a row's JSON holds it as a
// whole token (no letter or digit on either side), which is how it appears in
// every path this server writes. `instr` would also match a name inside a
// longer token (its `.png` inside a `.png2`); no reference the server writes
// does that, so a lookup sees every row the scan would.
//
// The index builds on the first upload-shaped query: one pass over the rows in
// slices, the read the scan was about to do anyway. Rows written before the
// pass are covered by it; rows after go through `written`, rows removed through
// `messageDeleted` and `threadsDeleted`, and a reopened database resets it, so
// the next query rebuilds from the rows that are there then. An async reader yields
// between slices and applies writes to the partial index as well.
import type { DatabaseSync } from "node:sqlite";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

/** A stored upload's file name: `${uuid}${extension}`. An uppercase uuid (a
 * client may send one) never matches, and takes the scan, where `instr` is
 * case-exact too. */
export const STORED_UPLOAD_NAME = new RegExp(`^${UUID}\\.[A-Za-z0-9]{1,10}$`);

const NAME_IN_JSON = new RegExp(`(?<![0-9A-Za-z])${UUID}\\.[A-Za-z0-9]{1,10}(?![A-Za-z0-9])`, "g");

const ROWS_SQL = "SELECT rowid, thread_id, id, json FROM messages WHERE rowid > ? ORDER BY rowid LIMIT ?";
/** Rows per pass slice, so one build never holds a long transcript's JSON in
 * memory at once. */
const ROWS_PER_PASS = 512;
/** A pass starts over when the file is reopened under it; after this many
 * tries the query takes the scan and a later one rebuilds. */
const PASS_ATTEMPTS = 3;

interface AttachmentNameRow { rowid: number | bigint; thread_id: string; id: string; json: string }

export interface AttachmentNameIndex {
  /** Records the names this row's JSON holds now, replacing what it held
   * before. Keeps the index exact while it is built; a no-op before. */
  written(threadId: string, messageId: string, json: string): void;
  /** Forgets one row (a deleted message). */
  messageDeleted(threadId: string, messageId: string): void;
  /** Forgets every row of the threads given. */
  threadsDeleted(threadIds: readonly string[]): void;
  /** Finish the shared index in slices before checking a stored name. */
  ready(name: string): Promise<void> | null;
  /** The threads whose messages name `name`, or null when the index cannot
   * answer (a name no upload could have, or a pass that never settled): the
   * caller falls back to the SQL scan. */
  threadsFor(name: string): string[] | null;
  /** Forgets everything; the next query rebuilds from the rows there then. */
  reset(): void;
  /** Passes that settled. */
  readonly builds: number;
}

export function createAttachmentNameIndex(deps: { database: () => DatabaseSync }): AttachmentNameIndex {
  /** name -> threadId -> the message ids in that thread holding the name. */
  const byName = new Map<string, Map<string, Set<string>>>();
  /** threadId -> messageId -> the names that message holds. */
  const byThread = new Map<string, Map<string, ReadonlySet<string>>>();
  let built = false;
  let builds = 0;

  function namesIn(json: string): ReadonlySet<string> {
    const found = new Set<string>();
    for (const match of json.matchAll(NAME_IN_JSON)) found.add(match[0]);
    return found;
  }

  function drop(threadId: string, messageId: string, names: ReadonlySet<string>): void {
    for (const name of names) {
      const threads = byName.get(name);
      if (!threads) continue;
      const messages = threads.get(threadId);
      if (!messages) continue;
      messages.delete(messageId);
      if (!messages.size) threads.delete(threadId);
      if (!threads.size) byName.delete(name);
    }
  }

  function forget(threadId: string, messageId: string): void {
    const previous = byThread.get(threadId)?.get(messageId);
    if (!previous) return;
    drop(threadId, messageId, previous);
    const thread = byThread.get(threadId);
    if (thread) {
      thread.delete(messageId);
      if (!thread.size) byThread.delete(threadId);
    }
  }

  function record(threadId: string, messageId: string, names: ReadonlySet<string>): void {
    forget(threadId, messageId);
    if (!names.size) return;
    let thread = byThread.get(threadId);
    if (!thread) byThread.set(threadId, thread = new Map());
    thread.set(messageId, names);
    for (const name of names) {
      let threads = byName.get(name);
      if (!threads) byName.set(name, threads = new Map());
      let ids = threads.get(threadId);
      if (!ids) threads.set(threadId, ids = new Set());
      ids.add(messageId);
    }
  }

  /** One pass over the rows. False when the handle was replaced under it: the
   * rows read may no longer be the rows there. */
  function* pass(opened: DatabaseSync): Generator<void, boolean> {
    byName.clear();
    byThread.clear();
    const read = opened.prepare(ROWS_SQL);
    let after = 0;
    for (;;) {
      const slice = read.all(after, ROWS_PER_PASS) as unknown as AttachmentNameRow[];
      if (!slice.length) return true;
      for (const row of slice) record(row.thread_id, row.id, namesIn(row.json));
      after = Number(slice[slice.length - 1]!.rowid);
      yield;
      if (deps.database() !== opened) return false;
    }
  }

  function* build(): Generator<void, boolean> {
    for (let attempt = 0; attempt < PASS_ATTEMPTS; attempt++) {
      if (yield* pass(deps.database())) {
        built = true;
        builds++;
        return true;
      }
    }
    return false;
  }

  let building: Generator<void, boolean> | null = null;
  let pending: Promise<void> | null = null;

  function begin() {
    // Opening the database for the first time can itself reset this index.
    if (!building) deps.database();
    return building ??= build();
  }

  async function fill(current: Generator<void, boolean>) {
    try {
      while (building === current && !current.next().done) await new Promise<void>(resolve => setImmediate(resolve));
    } finally {
      if (building === current) building = pending = null;
    }
  }

  return {
    ready(name) {
      if (built || !STORED_UPLOAD_NAME.test(name)) return null;
      const current = begin();
      return pending ??= Promise.resolve().then(() => fill(current));
    },
    written(threadId, messageId, json) {
      if (!built && !building) return;
      record(threadId, messageId, namesIn(json));
    },
    messageDeleted(threadId, messageId) {
      if (!built && !building) return;
      forget(threadId, messageId);
    },
    threadsDeleted(threadIds) {
      if (!built && !building) return;
      for (const threadId of threadIds) {
        const thread = byThread.get(threadId);
        if (!thread) continue;
        for (const [messageId, names] of thread) drop(threadId, messageId, names);
        byThread.delete(threadId);
      }
    },
    threadsFor(name) {
      if (!STORED_UPLOAD_NAME.test(name)) return null;
      if (!built) {
        const current = begin();
        try {
          while (!current.next().done) { /* synchronous callers finish the same scan */ }
        } finally {
          building = pending = null;
        }
        if (!built) return null;
      }
      const threads = byName.get(name);
      return threads ? [...threads.keys()] : [];
    },
    reset() {
      building = pending = null;
      built = false;
      byName.clear();
      byThread.clear();
    },
    get builds() { return builds; },
  };
}
