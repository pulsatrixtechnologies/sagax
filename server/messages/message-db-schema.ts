import type { DatabaseSync } from "node:sqlite";

export function ensureMessageSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      thread_id TEXT NOT NULL,
      id TEXT NOT NULL,
      at INTEGER NOT NULL,
      role TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT,
      json TEXT NOT NULL,
      PRIMARY KEY (thread_id, id)
    );
    CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id);
    -- at is not part of the primary key, so newest-per-thread reads cannot
    -- walk these rows in time order on messages_thread. Created on every
    -- open, including a database that already has messages.
    CREATE INDEX IF NOT EXISTS messages_thread_at ON messages(thread_id, at);
    -- kind-filtered scans: working goal runs and similar.
    CREATE INDEX IF NOT EXISTS messages_kind ON messages(kind);
    CREATE TABLE IF NOT EXISTS thread_state (
      thread_id TEXT PRIMARY KEY,
      active_leaf_id TEXT
    );
    CREATE TABLE IF NOT EXISTS thread_reads (
      thread_id TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (thread_id, participant_id)
    );
    CREATE TABLE IF NOT EXISTS chat_followups (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      send_id TEXT,
      status TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_followups_receipt ON chat_followups(kind, owner_id, thread_id, send_id);
    -- deleteThread / rebind followups by thread alone (receipt index is kind-led).
    CREATE INDEX IF NOT EXISTS chat_followups_thread ON chat_followups(thread_id);
    CREATE TABLE IF NOT EXISTS command_receipts (
      kind TEXT NOT NULL,
      key TEXT NOT NULL,
      at INTEGER NOT NULL,
      result TEXT NOT NULL,
      PRIMARY KEY (kind, key)
    );
  `);
}

/** Exercise the live database and its journal without touching a conversation.
 * A single row bounds storage across all supervisor checks. */
export function probeDatabase(database: DatabaseSync): void {
  database.prepare("SELECT 1 FROM messages LIMIT 1").get();
  database.exec("CREATE TABLE IF NOT EXISTS supervisor_probe (id INTEGER PRIMARY KEY, at INTEGER NOT NULL)");
  database.prepare("INSERT OR REPLACE INTO supervisor_probe VALUES (1, ?)").run(Date.now());
}
