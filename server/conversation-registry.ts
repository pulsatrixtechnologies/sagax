// Conversation rows beside the JSON (plan: conversations in a database, lot 2).
//
// `registry.db` holds one row per conversation of every bot and room, a copy
// of the JSON's `tasks` entries, with busy, activity and turnStartedAt
// stripped the way a JSON save strips them. The JSON files stay the source:
// readers keep using memory, and nothing answers a person from these rows
// yet. A save writes its JSON first, as today, then writes the rows that
// save named in one transaction. A failed row write never throws: the JSON
// is already the source, the rows are marked stale, and the next start
// rebuilds them.
//
// The file is created beside bots.json, owner only, WAL, durability NORMAL
// while the JSON is still the source. Version 2 means "the rows are a copy":
// a file at version 2 or below is rebuilt from the JSON after every start.
// Version 3 (the rows are the source) is a later lot: this release leaves a
// version-3 file alone, never writing, rebuilding or lowering it.
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { setImmediate as yieldLoop } from "node:timers/promises";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { ensureOwnerOnlyAcl } from "./owner-only-acl.ts";
import { persistedBotTask, persistedPin } from "./conversation-save-names.ts";
import type { BotRecord } from "./store-records.ts";

/** The database file beside the JSON files. */
export const REGISTRY_FILE = "registry.db";
/** Version 2: the rows are a copy of the JSON, rebuilt whenever it disagrees. */
export const ROWS_COPY_VERSION = 2;
/** Rows copied per slice during a rebuild. */
const SLICE_ROWS = 256;
/** A rebuild yields to the event loop at least this often: it runs a few
 * milliseconds at a time, so startup is not held. */
const SLICE_MS = 4;

/** What a room conversation looks like as the rows file holds it: the same
 * fields a groups.json save persists. */
export type RegistryGroup = { id: string; tasks?: readonly { threadId: string; pinned?: boolean }[] };

type RegistryTask = { threadId: string; pinned?: boolean };

/** One owner's conversations as the rows copy them: the same text the
 * JSON save persists, busy, activity and turnStartedAt left out. */
type Owner = { kind: "bot" | "group"; id: string; tasks: readonly RegistryTask[] };

function ownersOf(bots: readonly BotRecord[], groups: readonly RegistryGroup[]): Owner[] {
  const botOwners: Owner[] = bots.map((bot) => ({ kind: "bot", id: bot.id, tasks: (bot.tasks ?? []).map(persistedBotTask) }));
  const groupOwners: Owner[] = groups.map((group) => ({ kind: "group", id: group.id, tasks: (group.tasks ?? []).map((task) => persistedPin(task)) }));
  return [...botOwners, ...groupOwners];
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The identity of the conversation lists: the rows claim to be a copy of
 * exactly these texts. */
function jsonIdentity(owners: readonly Owner[]): string {
  return sha256(JSON.stringify(owners.map((owner) => [owner.kind, owner.id, owner.tasks.map((task) => JSON.stringify(task))])));
}

class RegistryConnection {
  private db: DatabaseSync | undefined;
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  get open(): boolean {
    return this.db !== undefined;
  }

  close(): void {
    this.db?.close();
    this.db = undefined;
  }

  connect(): DatabaseSync {
    if (this.db) return this.db;
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    // Create with owner-only permissions and repair one that inherited a
    // broader umask, the way messages.db does.
    closeSync(openSync(this.path, "a", 0o600));
    try {
      chmodSync(this.path, 0o600);
    } catch {
      /* best effort */
    }
    if (process.platform === "win32") ensureOwnerOnlyAcl(this.path);
    this.db = new DatabaseSync(this.path);
    return this.db;
  }

  /** The file's user_version, read on a separate connection so a transaction
   * still open on the main one never blocks it. 0 with no file. */
  version(): number {
    return readVersion(this.path);
  }
}

/** Writes conversation rows beside the JSON, and never throws on a row
 * failure: the JSON is the source. */
export class ConversationRegistry {
  private readonly connection: RegistryConnection;
  private readonly dataDir: string;
  /** true while the rows may disagree with the JSON and must not be trusted. */
  private stale = false;
  /** true once the rows hold every conversation of the last read or write. */
  private complete = false;
  /** A rebuild is running: a save's rows wait for it, then flush. */
  private rebuilding: Promise<void> | null = null;
  /** true once a row step proved the file unusable: no-op until the next start. */
  private disabled = false;
  /** WAL was set on the connection already: re-running it inside a
   * transaction would block this connection on its own transaction. */
  private primed = false;
  /** true while a rebuild or write is inside its transaction. */
  private writing = false;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.connection = new RegistryConnection(join(dataDir, REGISTRY_FILE));
  }

  get file(): string {
    return join(this.dataDir, REGISTRY_FILE);
  }

  /** The connection is closed at exit: no handle is left for the next start. */
  close(): void {
    this.connection.close();
  }

  /** The connection the rows are written on: what the file's durability is
   * (WAL with NORMAL while the JSON is the source), read by the tests. */
  heldConnection(): DatabaseSync {
    return this.ensureSchema();
  }

  /** The files' waiting writes are flushed by the store that owns them. */
  private flushFiles(): void {
    for (const file of this.flushFilesAt) file();
    this.flushFilesAt = [];
  }

  private flushFilesAt: (() => void)[] = [];

  /** The store hands its files' flushes here: at exit they run before the
   * rows of the last save are written. */
  adoptFlush(flush: () => void): void {
    this.flushFilesAt.push(flush);
  }

  /** What the rows hold and whether they can be trusted. */
  get state(): { stale: boolean; complete: boolean; version: number; rows: number } {
    return {
      stale: this.stale,
      complete: this.complete,
      version: this.connection.version(),
      rows: existsSync(this.file) ? countRows(this.connection.connect()) : 0,
    };
  }

  /** The store's start (plan lot 2). The file's version is read off the
   * event loop; the rows are rebuilt in slices after the server listens, so
   * startup is not held. A failure of either throws nothing: the JSON is the
   * source. */
  beginStore(): Promise<void> {
    return this.begin().catch((error) => {
      console.error(`registry: the rows could not be read (${error instanceof Error ? error.message : String(error)})`);
    });
  }

  rebuildStore(bots: readonly BotRecord[], groups: readonly RegistryGroup[]): Promise<void> {
    return this.rebuild(bots, groups).catch((error) => {
      console.error(`registry: the rebuild failed (${error instanceof Error ? error.message : String(error)})`);
    });
  }

  /** Compare the rows against the conversation lists: false when any row
   * differs, is missing, or is extra (the rows are a copy). */
  verifyStore(bots: readonly BotRecord[], groups: readonly RegistryGroup[]): boolean {
    return this.verify(bots, groups);
  }

  /** The store hands its files' flushes here: at exit they run before the
   * rows of the last save are written (adoptFlush). */
  closeStore(): void {
    this.flushFiles();
    this.close();
  }

  /** At start, off the event loop: read the file's version and whether the
   * rows can be trusted until the rebuild. No file yet is version 0: the
   * rebuild creates it. A version above 2 belongs to a later release: the
   * rows stay off for this run, and the file is left as it is. */
  async begin(): Promise<void> {
    await yieldLoop();
    if (this.disabled) return;
    let version: number;
    try {
      version = this.connection.version();
    } catch {
      this.disabled = true;
      return;
    }
    if (version > ROWS_COPY_VERSION) {
      this.disabled = true;
      return;
    }
    if (version === 0) return;
    if (version < ROWS_COPY_VERSION) {
      // Below version 2 the rows are a copy and the file is disposable: a
      // damaged file is rebuilt at the next start. A version-1 file that
      // already holds rows is the exception: it is not disposable and stays.
      this.complete = version === 1 && countRows(this.connection.connect()) > 0;
      this.stale = !this.complete;
      return;
    }
    // Version 2 with rows: a crash between a JSON rename and the row commit
    // left them here. The next start rebuilds them; they are kept until then.
    this.complete = countRows(this.connection.connect()) > 0;
  }

  /** After a JSON file was written: write the rows that file's save changed,
   * in one transaction. A failure marks the rows stale instead of throwing.
   * The ids come from the save that just landed, so only the rows of that
   * file are written: the other file's rows keep their last write. A save
   * during a rebuild waits: its names are written once the rebuild commits. */
  afterSave(file: "bots" | "groups", changed: readonly string[], bots: readonly BotRecord[], groups: readonly RegistryGroup[]): void {
    if (this.disabled || !changed.length) return;
    if (this.rebuilding) {
      for (const id of changed) this.waitingNames[file].add(id);
      this.waitingLists = { bots, groups };
      return;
    }
    this.writeSaved(file, changed, bots, groups);
  }

  /** Names saved while a rebuild ran, per file, and the lists of the last of
   * those saves: written once the rebuild commits (flushWaiting). */
  private waitingNames = { bots: new Set<string>(), groups: new Set<string>() };
  private waitingLists: { bots: readonly BotRecord[]; groups: readonly RegistryGroup[] } | null = null;

  private flushWaiting(): void {
    const lists = this.waitingLists;
    this.waitingLists = null;
    for (const file of ["bots", "groups"] as const) {
      const names = [...this.waitingNames[file]];
      this.waitingNames[file].clear();
      if (lists && names.length && !this.disabled) this.writeSaved(file, names, lists.bots, lists.groups);
    }
  }

  private writeSaved(file: "bots" | "groups", changed: readonly string[], bots: readonly BotRecord[], groups: readonly RegistryGroup[]): void {
    try {
      this.writeRows(file, changed, bots, groups);
    } catch (error) {
      this.stale = true;
      this.complete = false;
      console.error(`registry: a row write failed; the rows are stale until the next start (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  /** The rebuild: copy every conversation into the rows in slices of a few
   * milliseconds, after the server is listening, so startup is not held.
   * Running it twice gives the same rows. */
  async rebuild(bots: readonly BotRecord[], groups: readonly RegistryGroup[]): Promise<void> {
    if (this.disabled) return;
    const running = this.rebuilding ?? this.runRebuild(bots, groups);
    this.rebuilding = running;
    try {
      await running;
    } finally {
      if (this.rebuilding === running) {
        this.rebuilding = null;
        this.flushWaiting();
      }
    }
  }

  private async runRebuild(bots: readonly BotRecord[], groups: readonly RegistryGroup[]): Promise<void> {
    const owners = ownersOf(bots, groups);
    const identity = jsonIdentity(owners);
    const rows = owners.flatMap((owner) => owner.tasks.map((task, seq) => ({ owner, task, seq })));
    const insert = "INSERT INTO threads (thread_id, owner_kind, owner_id, seq, record) VALUES (?, ?, ?, ?, ?)";
    try {
      const db = this.ensureSchema();
      // One transaction per slice: the transaction never spans a yield, so a
      // save that lands between two slices waits on nothing but the slice.
      db.exec(`BEGIN IMMEDIATE;
        DELETE FROM threads;
        DELETE FROM registry_meta WHERE key = 'json_identity';
        COMMIT`);
      let done = 0;
      let sliceStart = Date.now();
      while (done < rows.length) {
        const end = Math.min(rows.length, done + SLICE_ROWS);
        db.exec("BEGIN IMMEDIATE");
        this.writing = true;
        try {
          const prepared = db.prepare(insert);
          for (; done < end; done += 1) {
            const { owner, task, seq } = rows[done]!;
            prepared.run(task.threadId, owner.kind, owner.id, seq, JSON.stringify(task));
          }
          db.exec("COMMIT");
        } finally {
          this.writing = false;
        }
        if (done < rows.length && Date.now() - sliceStart >= SLICE_MS) {
          await yieldLoop();
          sliceStart = Date.now();
        }
      }
      const final = this.connection.connect();
      final.exec("BEGIN IMMEDIATE");
      this.writeIdentity(final, identity);
      final.exec("COMMIT");
      this.raiseVersion(final);
      this.stale = false;
      this.complete = true;
    } catch (error) {
      try {
        if (this.writing) this.connection.connect().exec("ROLLBACK");
      } catch {
        /* the connection is dropped below */
      }
      this.stale = true;
      this.complete = false;
      this.disabled = true;
      this.connection.close();
      console.error(`registry: the rebuild failed; the rows stay stale until the next start (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  private writeRows(file: "bots" | "groups", changed: readonly string[], bots: readonly BotRecord[], groups: readonly RegistryGroup[]): void {
    const kind = file === "bots" ? "bot" : "group";
    const owners = ownersOf(bots, groups).filter((owner) => owner.kind === kind);
    const db = this.ensureSchema();
    const wanted = new Set(changed);
    const owned = new Set(owners.flatMap((owner) => owner.tasks.map((task) => task.threadId)));
    db.exec("BEGIN IMMEDIATE");
    this.writing = true;
    try {
      const put = db.prepare(`INSERT INTO threads (thread_id, owner_kind, owner_id, seq, record)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET owner_kind = excluded.owner_kind, owner_id = excluded.owner_id, seq = excluded.seq, record = excluded.record`);
      for (const owner of owners) {
        if (!owner.tasks.some((task) => wanted.has(task.threadId))) continue;
        owner.tasks.forEach((task, seq) => put.run(task.threadId, owner.kind, owner.id, seq, JSON.stringify(task)));
      }
      const remove = db.prepare("DELETE FROM threads WHERE thread_id = ?");
      for (const id of wanted) if (!owned.has(id)) remove.run(id);
      this.writeIdentity(db, jsonIdentity(ownersOf(bots, groups)));
      db.exec("COMMIT");
      this.raiseVersion(db);
      this.stale = false;
      this.complete = true;
    } finally {
      this.writing = false;
      try {
        db.exec("ROLLBACK");
      } catch {
        /* committed already, or the transaction never opened */
      }
    }
  }

  /** The file's version is raised only when the rows are written: a start
   * reads it, it does not change it. It is never lowered. */
  private raiseVersion(db: DatabaseSync): void {
    if (userVersion(db) < ROWS_COPY_VERSION) db.exec(`PRAGMA user_version = ${ROWS_COPY_VERSION}`);
  }

  private writeIdentity(db: DatabaseSync, identity: string): void {
    db.prepare(`INSERT INTO registry_meta (key, value) VALUES ('json_identity', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(identity);
  }

  private ensureSchema(): DatabaseSync {
    const db = this.connection.connect();
    if (!this.primed) {
      // A file a later release owns (version 3, the rows are the source) is
      // left alone, even when a save or a rebuild comes before begin.
      if (userVersion(db) > ROWS_COPY_VERSION) {
        this.disabled = true;
        throw new Error(`the rows file is at version ${userVersion(db)}, newer than this release: it is left alone`);
      }
      this.primed = true;
      // WAL, and durability NORMAL while the JSON is still the source: the
      // rows are a copy, so a power loss rebuilds them. A full-sync journal
      // would sync every row commit on the event loop for a copy.
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL");
    }
    db.exec(`CREATE TABLE IF NOT EXISTS threads (
      thread_id TEXT PRIMARY KEY,
      owner_kind TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      record TEXT NOT NULL CHECK (json_valid(record))
    );
    CREATE INDEX IF NOT EXISTS threads_owner_seq ON threads(owner_kind, owner_id, seq);
    CREATE TABLE IF NOT EXISTS registry_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );`);
    return db;
  }

  /** The verifier: compare every row's text, order and count against the
   * conversation lists. Returns false when any row differs, is missing, or is
   * extra: the rows are a copy, so anything else means they went stale. */
  verify(bots: readonly BotRecord[], groups: readonly RegistryGroup[]): boolean {
    try {
      const owners = ownersOf(bots, groups);
      const db = this.connection.connect();
      const stored = db.prepare("SELECT value FROM registry_meta WHERE key = 'json_identity'").get() as { value?: string } | undefined;
      if (stored?.value !== jsonIdentity(owners)) return false;
      const expected = new Map<string, string>();
      for (const owner of owners) {
        owner.tasks.forEach((task, seq) => expected.set(rowKey(owner.kind, owner.id, seq), JSON.stringify(task)));
      }
      const seen = new Set<string>();
      for (const row of db.prepare("SELECT owner_kind, owner_id, seq, record FROM threads").iterate()) {
        const key = rowKey(String(row.owner_kind), String(row.owner_id), Number(row.seq));
        seen.add(key);
        if (expected.get(key) !== String(row.record)) return false;
      }
      return seen.size === expected.size;
    } catch {
      return false;
    }
  }
}

function rowKey(kind: string, id: string, seq: number): string {
  return `${kind} ${id} ${seq}`;
}

function userVersion(db: DatabaseSync): number {
  return Number((db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined)?.user_version ?? 0);
}

function readVersion(path: string): number {
  // No file yet is version 0: a first start creates it with the rebuild.
  if (!existsSync(path)) return 0;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return userVersion(db);
  } finally {
    db.close();
  }
}

function countRows(db: DatabaseSync): number {
  const row = db.prepare("SELECT COUNT(*) AS count FROM threads").get() as { count?: number } | undefined;
  return Number(row?.count ?? 0);
}

/** The doctor line: what the conversation rows hold right now, as one
 * machine-readable line. Reads the file only; it changes nothing. */
export function registryDoctorLine(dataDir: string): { present: boolean; version: number; rows: number; identity: string | null } {
  const file = join(dataDir, REGISTRY_FILE);
  if (!existsSync(file)) return { present: false, version: 0, rows: 0, identity: null };
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const version = Number((db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined)?.user_version ?? 0);
      const rows = Number((db.prepare("SELECT COUNT(*) AS count FROM threads").get() as { count?: number } | undefined)?.count ?? 0);
      const meta = db.prepare("SELECT value FROM registry_meta WHERE key = 'json_identity'").get() as { value?: string } | undefined;
      return { present: true, version, rows, identity: meta?.value ?? null };
    } finally {
      db.close();
    }
  } catch {
    return { present: true, version: 0, rows: 0, identity: null };
  }
}
