// Keep the Store's serialization and rollback rules. SQLite changes only
// the rows whose persisted content or order changed, in one transaction.
import { chmodSync, closeSync, constants, existsSync, lstatSync, openSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { OwnedFile } from "../atomic.ts";
import { ensureOwnerOnlyAcl } from "../owner-only-acl.ts";
import type { BotRecord } from "../store.ts";

function transaction<T>(path: string, run: (db: DatabaseSync) => T): T {
  if (existsSync(path) && !lstatSync(path).isFile()) throw new Error("Invalid registry file");
  closeSync(openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600));
  if (process.platform === "win32") ensureOwnerOnlyAcl(path);
  else chmodSync(path, 0o600);
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA journal_mode=WAL;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS registry (source TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS records (
        bot TEXT NOT NULL, thread TEXT NOT NULL, position INTEGER NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY(bot, thread)
      ) WITHOUT ROWID;`);
    const result = run(db);
    db.exec("COMMIT");
    return result;
  } finally {
    // Closing rolls back an unfinished transaction.
    db.close();
  }
}

function sourceStamp(file: string): string {
  if (!existsSync(file)) return "";
  const stat = statSync(file);
  if (!lstatSync(file).isFile()) throw new Error("Invalid registry source");
  return [stat.ino, stat.size, stat.mtimeMs].join(":");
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

function load(db: DatabaseSync, file: string): string {
  const stamp = sourceStamp(file);
  const previous = db.prepare("SELECT source FROM registry").get();
  // A restored JSON file wins. Removing the original after import is safe.
  if (!previous || (stamp && stamp !== previous.source)) {
    const text = stamp ? readFileSync(file, "utf8") : "[]";
    save(db, text);
    db.exec("DELETE FROM registry");
    db.prepare("INSERT INTO registry VALUES (?)").run(stamp);
  }
  return roster(db);
}

function roster(db: DatabaseSync): string {
  const bots = new Map<string, BotRecord>();
  for (const row of db.prepare("SELECT * FROM records ORDER BY thread != '', position").iterate()) {
    const body = JSON.parse(String(row.body));
    if (row.thread === "") bots.set(String(row.bot), body);
    else bots.get(String(row.bot))!.tasks!.push(body);
  }
  return JSON.stringify([...bots.values()]);
}

export const REGISTRY_DB = "bot-registry.db";

/** Readers outside Store never take over its pending writes or import JSON. */
export function registrySnapshot(root: string): BotRecord[] | undefined {
  const path = join(root, REGISTRY_DB);
  if (!existsSync(path)) return undefined;
  if (!lstatSync(path).isFile()) throw new Error("Invalid registry file");
  const db = new DatabaseSync(path, { readOnly: true });
  try { return JSON.parse(roster(db)); }
  finally { db.close(); }
}

export function botRegistry(file: string): OwnedFile {
  const path = join(dirname(file), REGISTRY_DB);
  // Once migrated, never silently reopen the stale pre-migration snapshot.
  if (!existsSync(path) && process.env.SAGAX_REGISTRY_STORAGE?.trim().toLowerCase() !== "sqlite") {
    return new OwnedFile(file, { mode: 0o600 });
  }
  return new OwnedFile(path, { mode: 0o600 }, {
    read: () => transaction(path, (db) => load(db, file)),
    write: (text) => transaction(path, (db) => save(db, text)),
  });
}
