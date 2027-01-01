// Keep the Store's serialization and rollback rules. SQLite changes only
// the rows whose persisted content or order changed, in one transaction.
import { accessSync, chmodSync, closeSync, constants, existsSync, lstatSync, openSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { OwnedFile } from "../atomic.ts";
import { ensureOwnerOnlyAcl } from "../owner-only-acl.ts";
import type { BotRecord } from "../store-records.ts";
import { isRegistryMarker, MISSING_INDEX, REGISTRY_VERSION, registryVersion, writeRegistryMarker } from "./bot-registry-fence.ts";

// Keep one connection per owner. Closing the last connection between saves
// lets a snapshot race a deferred write for the exclusive WAL recovery lock.
class RegistryConnection {
  private current?: { db: DatabaseSync; dev: bigint; ino: bigint };

  close(): void {
    this.current?.db.close();
    this.current = undefined;
  }

  transaction<T>(path: string, run: (db: DatabaseSync) => T): T {
    const stat = existsSync(path) ? lstatSync(path, { bigint: true }) : undefined;
    if (stat && !stat.isFile()) throw new Error("Invalid registry file");
    if (this.current && (stat?.dev !== this.current.dev || stat.ino !== this.current.ino)) this.close();
    // Closing an unrelated descriptor for a live SQLite file can release its locks.
    if (!stat) closeSync(openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | constants.O_NOFOLLOW, 0o600));
    if (process.platform === "win32") ensureOwnerOnlyAcl(path);
    else chmodSync(path, 0o600);
    accessSync(path, constants.W_OK);
    if (!this.current) {
      const { dev, ino } = stat ?? lstatSync(path, { bigint: true });
      this.current = { db: new DatabaseSync(path), dev, ino };
    }
    const { db } = this.current;
    try {
      // A newer release's index is neither read nor written (#8007).
      const version = registryVersion(db);
      db.exec(`PRAGMA journal_mode=WAL;
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS registry (source TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS records (
          bot TEXT NOT NULL, thread TEXT NOT NULL, position INTEGER NOT NULL, body TEXT NOT NULL,
          PRIMARY KEY(bot, thread)
        ) WITHOUT ROWID;`);
      if (version < REGISTRY_VERSION) db.exec(`PRAGMA user_version=${REGISTRY_VERSION}`);
      const result = run(db);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      // Closing rolls back an unfinished transaction.
      this.close();
      throw error;
    }
  }
}

function sourceStamp(file: string): string {
  if (!existsSync(file)) return "";
  const stat = statSync(file);
  if (!lstatSync(file).isFile()) throw new Error("Invalid registry source");
  return [stat.ino, stat.size, stat.mtimeMs].join(":");
}

/** The stamp keeps the inode and the exact mtime, which releases 0.8.205 to 0.8.207 compare whole. A copy gives the
 * list a new inode, and macOS's bundled rsync -a cuts its mtime to the second: the size and the mtime's whole second
 * decide, so a copy that keeps the mtime at least to the second (cp -Rp, ditto, rsync -a) is the same list. A copy
 * with a new mtime (a plain cp -R) is not (#8007). */
function sameSource(stamp: string, stored: string): boolean {
  const [, size, mtime] = stamp.split(":");
  const [, storedSize, storedMtime] = stored.split(":");
  return size === storedSize && Math.floor(Number(mtime) / 1000) === Math.floor(Number(storedMtime) / 1000);
}

function save(db: DatabaseSync, text: string): void {
  const bots: BotRecord[] = JSON.parse(text);
  if (!Array.isArray(bots)) throw new Error("Expected a bot list");
  const remaining = new Map<string, Set<string>>();
  for (const row of db.prepare("SELECT bot, thread FROM records").iterate()) {
    const id = String(row.bot);
    if (!remaining.has(id)) remaining.set(id, new Set());
    remaining.get(id)!.add(String(row.thread));
  }
  const put = db.prepare(`INSERT INTO records VALUES (?, ?, ?, ?)
    ON CONFLICT(bot, thread) DO UPDATE SET position=excluded.position, body=excluded.body
    WHERE records.position != excluded.position OR records.body != excluded.body`);
  const seen = new Set<string>();
  bots.forEach(({ tasks, ...bot }, position) => {
    if (!bot.id || seen.has(bot.id)) throw new Error("Invalid bot identity");
    seen.add(bot.id);
    put.run(bot.id, "", position, JSON.stringify(tasks ? { ...bot, tasks: [] } : bot));
    remaining.get(bot.id)?.delete("");
    const threads = new Set<string>();
    tasks?.forEach((task, index) => {
      if (!task.threadId || threads.has(task.threadId)) throw new Error("Invalid task identity");
      threads.add(task.threadId);
      put.run(bot.id, task.threadId, index, JSON.stringify(task));
      remaining.get(bot.id)?.delete(task.threadId);
    });
  });
  const remove = db.prepare("DELETE FROM records WHERE bot=? AND thread=?");
  for (const [bot, threads] of remaining) for (const thread of threads) remove.run(bot, thread);
}

function setSource(db: DatabaseSync, stamp: string): void {
  db.exec("DELETE FROM registry");
  db.prepare("INSERT INTO registry VALUES (?)").run(stamp);
}

function load(db: DatabaseSync, file: string, marker: boolean): BotRecord[] {
  const previous = db.prepare("SELECT source FROM registry").get();
  if (marker) {
    // The marker is never imported, and rows that never held a roster are not one (#8007).
    if (!previous) throw new Error(MISSING_INDEX);
    // A crash between the marker and its stamp, a copy or a restore leaves another stamp: releases 0.8.205 to
    // 0.8.207 read the rows only when the whole stamp matches.
    const stamp = sourceStamp(file);
    if (stamp !== previous.source) setSource(db, stamp);
    return roster(db);
  }
  const stamp = sourceStamp(file);
  // A list found at a first start, or put in the marker's place by hand (a restore), wins.
  if (!previous || (stamp && !sameSource(stamp, String(previous.source)))) {
    save(db, stamp ? readFileSync(file, "utf8") : "[]");
    setSource(db, stamp);
  }
  return roster(db);
}

/** Loads the roster, then puts the marker in place of bots.json and stores its stamp (#8007). The rows commit
 * first: a crash before the marker leaves the old list with its matching stamp, and after it the marker. */
function loadRoster(connection: RegistryConnection, path: string, file: string): BotRecord[] {
  const marker = isRegistryMarker(file);
  // No import and no fresh empty index beside the marker: the store's unreadable path takes over.
  if (marker && (!existsSync(path) || lstatSync(path).size === 0)) throw new Error(MISSING_INDEX);
  const bots = connection.transaction(path, (db) => load(db, file, marker));
  if (!marker) {
    try {
      writeRegistryMarker(file);
      const stamp = sourceStamp(file);
      connection.transaction(path, (db) => setSource(db, stamp));
    } catch (error) {
      // The rows hold the roster and the stored stamp still matches the list: the next start tries again.
      console.error("bot registry: bots.json could not be replaced by its marker", error);
    }
  }
  return bots;
}

function roster(db: DatabaseSync): BotRecord[] {
  const bots = new Map<string, BotRecord>();
  for (const row of db.prepare("SELECT * FROM records ORDER BY thread != '', position").iterate()) {
    const body = JSON.parse(String(row.body));
    if (row.thread === "") bots.set(String(row.bot), body);
    else bots.get(String(row.bot))!.tasks!.push(body);
  }
  return [...bots.values()];
}

export const REGISTRY_DB = "bot-registry.db";
/** The index and its SQLite side files: a copy of the folder carries the roster instead (#8007). */
export const REGISTRY_FILES = [REGISTRY_DB, `${REGISTRY_DB}-wal`, `${REGISTRY_DB}-shm`, `${REGISTRY_DB}-journal`];

/** Readers outside Store never take over its pending writes or import JSON. */
function readRegistry<T>(root: string, read: (db: DatabaseSync) => T): T | undefined {
  const path = join(root, REGISTRY_DB);
  if (!existsSync(path)) return undefined;
  if (!lstatSync(path).isFile()) throw new Error("Invalid registry file");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    registryVersion(db);
    return read(db);
  } finally { db.close(); }
}

export function registrySnapshot(root: string): BotRecord[] | undefined {
  return readRegistry(root, roster);
}

/** The first bot row suffices. Do not read or parse conversation bodies before Store loads. */
export function registryHasBots(root: string): boolean | undefined {
  return readRegistry(root, db => Boolean(db.prepare("SELECT 1 FROM records WHERE thread = '' LIMIT 1").get()));
}

/** The roster a copy of the data folder carries inline as bots.json, or undefined when bots.json is still the
 * folder's only roster. An index that cannot be read refuses the copy: the marker alone restores no bot (#8007). */
export function rosterForCopy(root: string): BotRecord[] | undefined {
  let bots: BotRecord[] | undefined;
  try {
    bots = registrySnapshot(root);
    if (!bots && isRegistryMarker(join(root, "bots.json"))) throw new Error(MISSING_INDEX);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Saved bots could not be read (${reason}), so this backup would lose them. No backup was made.`, { cause: error });
  }
  return bots;
}

// Every connection a registry has handed out, so a test can close them all:
// Windows refuses to rename or delete a sqlite file a connection still holds.
const OPEN_REGISTRIES = new Set<RegistryConnection>();

/** Test/shutdown hook — closes every open registry connection, like
 * closeMessageDb does for the message database. The next transaction reopens. */
export function closeBotRegistry(): void {
  for (const connection of OPEN_REGISTRIES) connection.close();
}

export function botRegistry(file: string) {
  const path = join(dirname(file), REGISTRY_DB);
  const connection = new RegistryConnection();
  OPEN_REGISTRIES.add(connection);
  const readBots = () => loadRoster(connection, path, file);
  const owner = new OwnedFile(path, { mode: 0o600 }, {
    close: () => { OPEN_REGISTRIES.delete(connection); connection.close(); },
    read: () => JSON.stringify(readBots()),
    write: (text) => connection.transaction(path, (db) => save(db, text)),
  });
  return Object.assign(owner, {
    loadBots(): BotRecord[] {
      const bots = readBots();
      // Keep the exact pre-migration text for write deduplication and handover.
      owner.loaded(JSON.stringify(bots));
      return bots;
    },
  });
}
