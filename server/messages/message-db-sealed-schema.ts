// The sealed (content-at-rest) schema and the recall index of the message
// database: the SQL predicates every waiting-row and projection scan reuses,
// the migration that adds the sealed columns, and the FTS5 index behind
// session_search. Called from open() in message-db.ts.
import { DatabaseSync } from "node:sqlite";
import { ensureContentKeySchema } from "../encryption/content-keys.ts";
import { ensureSearchIndex } from "./cjk-search.ts";

/** #9864: a sign-in or key card that may still wait on its person. A sealed
 * row whose projection predates these flags stays a candidate: the caller
 * checks the decoded card. */
export const OPEN_HANDED_CARD =
  "kind IN ('signin', 'secret', 'productKey') " +
  ["signIn.done", "signIn.cancelled", "signIn.superseded", "signIn.answeredInChat", "signIn.stopped",
    "secret.provided", "secret.dismissed", "secret.superseded", "secret.stopped"]
    .map((flag) => `AND COALESCE(json_extract(json, '$.${flag}'), 0) IN (0, '')`).join(" ");

/** A row holding a waiting row that may still be open (#3517): an input
 * request neither a reminder, answered nor expired; an attention card not
 * handled (when no input request); a proposal card neither answered,
 * dismissed nor expired. Falsy is any value JavaScript reads as false, so
 * no row the decoded check (personRequestOpen, the proposal check) keeps is
 * left out. The same text is the index's predicate and the query's, so
 * SQLite plans the query on messages_open_waiting_rows. */
export const OPEN_WAITING_ROW =
  "((json_extract(json, '$.inputRequest') IS NOT NULL " +
  "AND COALESCE(json_extract(json, '$.inputRequest.reminder'), 0) IN (0, '') " +
  "AND COALESCE(json_extract(json, '$.inputRequest.answered'), 0) IN (0, '') " +
  "AND COALESCE(json_extract(json, '$.inputRequest.expired'), 0) IN (0, '')) " +
  "OR (json_extract(json, '$.inputRequest') IS NULL AND json_extract(json, '$.attention') IS NOT NULL " +
  "AND COALESCE(json_extract(json, '$.attention.handledAt'), 0) IN (0, '')) " +
  "OR (json_extract(json, '$.card.proactiveProposal') IS NOT NULL " +
  "AND COALESCE(json_extract(json, '$.card.answered'), 0) IN (0, '') " +
  "AND COALESCE(json_extract(json, '$.card.dismissed'), 0) IN (0, '') " +
  "AND COALESCE(json_extract(json, '$.card.expired'), 0) IN (0, '')))";

/** A sealed row whose projection has no version: written before the
 * waiting flags were projected (SKELETON_VERSION). */
export const SEALED_UNPROJECTED = "sealed IS NOT NULL AND (json_extract(json, '$.v') IS NULL " +
  "OR (json_extract(json, '$.v') < 3 AND kind = 'options') " +
  "OR (json_extract(json, '$.v') < 4 AND kind = 'activity'))";

/** #11380: an activity row that may name where Auto worked (autoPlaceOf): a
 * sealed row by the flag of its projection (version 4), a plain one by its
 * tool's name. Never leaves a place out; the caller checks the decoded row. */
export const AUTO_PLACE_ROW = "kind = 'activity' AND CASE WHEN sealed IS NOT NULL THEN json_extract(json, '$.autoPlace') = 1 " +
  "ELSE json_extract(json, '$.tool.name') GLOB 'notice: Workspace: *' " +
  "OR (json_extract(json, '$.tool.ok') = 1 AND lower(json_extract(json, '$.tool.name')) GLOB '*computer_select') END";

/** #4587: an option card still following a routine check's run. A sealed
 * row carries it as a flag in its projection (version 3). */
export const CHECK_RUN_CARD = "json_extract(json, '$.card.checkRunId') IS NOT NULL";

// Content encryption at rest (docs/content-encryption.md): a sealed row has
// `sealed` (AES-256-GCM of the whole message), `key_id` (its content key),
// no `text`, and a cleartext projection in `json` (message-sealing.ts).
// Its blind index is a row of message_index (the keyed Bloom filter of a
// text or activity row; `words` when its keyed words are in
// messages_sealed_fts), written just after the row; no index row yet means
// not indexed yet. Plain rows have all three
// empty, so a database never encrypted reads exactly as before.
export function ensureSealedSchema(db: DatabaseSync): void {
  const columns = new Set((db.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>).map((column) => column.name));
  if (!columns.has("sealed")) db.exec("ALTER TABLE messages ADD COLUMN sealed BLOB");
  if (!columns.has("key_id")) db.exec("ALTER TABLE messages ADD COLUMN key_id TEXT");
  ensureContentKeySchema(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS content_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS thread_keys (
      thread_id TEXT PRIMARY KEY,
      key_id TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS thread_keys_key_id ON thread_keys(key_id);
    -- After key_id exists: erase-by-owner and migration scans.
    CREATE INDEX IF NOT EXISTS messages_key_id ON messages(key_id) WHERE key_id IS NOT NULL;
    -- Open permission cards at restart: json projection is cleartext even when sealed.
    CREATE INDEX IF NOT EXISTS messages_open_permission_cards ON messages(thread_id)
      WHERE json_extract(json, '$.card.requestType') = 'permission'
        AND json_extract(json, '$.card.requestId') IS NOT NULL
        AND json_extract(json, '$.card.answered') IS NULL
        AND COALESCE(json_extract(json, '$.card.dismissed'), 0) = 0
        AND COALESCE(json_extract(json, '$.card.expired'), 0) = 0;
    -- Cards with a request still open at restart, whatever their kind: the
    -- boot sweep of peer cards (openCardCandidates) reads only these rows
    -- instead of every transcript. answered and dismissed match any falsy
    -- value the full row could hold, so no row the sweep would settle is
    -- left out.
    CREATE INDEX IF NOT EXISTS messages_open_request_cards ON messages(thread_id)
      WHERE json_extract(json, '$.card.requestId') IS NOT NULL
        AND COALESCE(json_extract(json, '$.card.answered'), 0) IN (0, '')
        AND COALESCE(json_extract(json, '$.card.dismissed'), 0) IN (0, '');
    -- #3517: the waiting rows still open (a question in words, a person's
    -- attention card, a proposal card): the age expiry of waiting cards
    -- (openWaitingRowCandidates) reads only these rows instead of every
    -- transcript. A sealed row carries these flags in its projection.
    CREATE INDEX IF NOT EXISTS messages_open_waiting_rows ON messages(thread_id)
      WHERE ${OPEN_WAITING_ROW};
    -- #9864: the sign-in and key cards still open (the inbox)
    CREATE INDEX IF NOT EXISTS messages_open_handed_cards ON messages(thread_id)
      WHERE ${OPEN_HANDED_CARD};
    -- Sealed rows whose projection predates its version 2 (no waiting
    -- flags), version 3 for an option card or version 4 for an activity
    -- row: rewritten once by reprojectSealedRows, then this is empty. The
    -- indexes of the earlier predicates are replaced (#4587, #11380).
    DROP INDEX IF EXISTS messages_sealed_unprojected;
    DROP INDEX IF EXISTS messages_sealed_unprojected_v3;
    CREATE INDEX IF NOT EXISTS messages_sealed_unprojected_v4 ON messages(thread_id)
      WHERE ${SEALED_UNPROJECTED};
    -- #11380: the rows that name where Auto worked, read for every thread of
    -- every bot snapshot (readLastAutoPlace).
    CREATE INDEX IF NOT EXISTS messages_auto_places ON messages(thread_id)
      WHERE ${AUTO_PLACE_ROW};
    -- #4587: the option cards still following a routine check's run.
    CREATE INDEX IF NOT EXISTS messages_check_run_cards ON messages(thread_id)
      WHERE ${CHECK_RUN_CARD};
    CREATE VIRTUAL TABLE IF NOT EXISTS messages_sealed_fts USING fts5(
      words, prefixes, content='', contentless_delete=1, detail=column
    );
    CREATE TABLE IF NOT EXISTS message_index (
      rowid INTEGER PRIMARY KEY,
      thread_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      key_id TEXT NOT NULL,
      words INTEGER NOT NULL,
      bloom BLOB
    );
    CREATE INDEX IF NOT EXISTS message_index_thread ON message_index(thread_id);
    CREATE TRIGGER IF NOT EXISTS messages_sealed_ad AFTER DELETE ON messages WHEN old.key_id IS NOT NULL BEGIN
      DELETE FROM messages_sealed_fts WHERE rowid IN (SELECT rowid FROM message_index WHERE rowid = old.rowid AND words = 1);
      DELETE FROM message_index WHERE rowid = old.rowid;
    END;
    CREATE TRIGGER IF NOT EXISTS messages_sealed_au AFTER UPDATE OF sealed, key_id ON messages WHEN old.key_id IS NOT NULL BEGIN
      DELETE FROM messages_sealed_fts WHERE rowid IN (SELECT rowid FROM message_index WHERE rowid = old.rowid AND words = 1);
      DELETE FROM message_index WHERE rowid = old.rowid;
    END;
  `);
}

// Ranked recall over transcript text, for the bot's own session_search tool.
// An external-content FTS5 table over messages.text: the index stores no
// copy of the text, and three triggers keep it in step with every insert,
// update, and delete on `messages`. FTS5 ships inside node:sqlite, so this
// is no more of a dependency than the table it indexes. The sidebar's LIKE
// search below stays as it is — substring find over a single thread wants
// every occurrence, not a relevance ranking.
/** FTS5 is in every runtime Sagax supports — node:sqlite on Node ≥ 24
 * (package.json engines) and the Node inside Electron 43 — so a SQLite
 * without it is a mis-installed runtime, not a mode to run in. Say that,
 * instead of surfacing SQLite's own "no such module: fts5" from deep inside
 * open() with nothing about what to do. Anything else is rethrown as-is. */
export function describeMissingFts5(error: unknown): Error | null {
  const message = error instanceof Error ? error.message : String(error);
  if (!/no such module:\s*fts5/i.test(message)) return null;
  return new Error(
    `Sagax needs SQLite with FTS5, which is built into Node 24 and newer (and into the app). ` +
    `This Node (${process.version}) has none: install Node 24 or newer. (${message})`,
  );
}

export function ensureRecallIndex(db: DatabaseSync): void {
  try {
    ensureSearchIndex(db, { table: "messages", fts: "messages_fts", view: "messages_search", triggerPrefix: "messages_fts" });
  } catch (error) {
    throw describeMissingFts5(error) ?? error;
  }
}
