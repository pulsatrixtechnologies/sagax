import { closeSync, lstatSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isTemporaryBrowserSession, isTemporaryBrowserSessionId } from "../browser/browser-engine.ts";
import { DATA_DIR } from "../config.ts";
import { ensureOwnerOnlyAcl } from "../owner-only-acl.ts";
import { isCanonicalStoreId } from "../store-id.ts";
import type { PendingBotDeletion } from "./bot-deletion.ts";

/** Maximum JSON size read at once from either journal format. */
export const PENDING_FILE_CAP = 4 * 1024 * 1024;

/** A transaction publishes every bounded part of a large mark together. */
function openOverflow(create: boolean): DatabaseSync | null {
  const path = join(DATA_DIR, "bot-deletions.sqlite");
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) {
    if (!create) return null;
    closeSync(openSync(path, "wx", 0o600));
    ensureOwnerOnlyAcl(path);
  } else if (!file.isFile()) {
    throw new Error("The bot deletion database must be a regular file.");
  }
  const db = new DatabaseSync(path);
  try {
    db.exec("CREATE TABLE IF NOT EXISTS pending_threads (bot TEXT NOT NULL, part INTEGER NOT NULL, ids TEXT NOT NULL, PRIMARY KEY(bot, part)) STRICT");
    db.exec("CREATE TABLE IF NOT EXISTS pending_browsers (bot TEXT PRIMARY KEY, session TEXT NOT NULL) STRICT");
    return db;
  } catch (error) { db.close(); throw error; }
}

export function overflowBotDeletions(): PendingBotDeletion[] {
  const db = openOverflow(false);
  if (!db) return [];
  try {
    const marks = new Map<string, string[]>();
    const invalid = new Set<string>();
    const parts = db.prepare("SELECT bot, CASE WHEN length(CAST(ids AS BLOB)) <= ? THEN ids END AS ids FROM pending_threads ORDER BY bot, part");
    for (const { bot, ids } of parts.iterate(PENDING_FILE_CAP)) {
      if (!isCanonicalStoreId(bot)) continue;
      let values: unknown;
      try { values = typeof ids === "string" ? JSON.parse(ids) : null; } catch { values = null; }
      if (!Array.isArray(values) || !values.every(isCanonicalStoreId)) { invalid.add(bot); continue; }
      let threads = marks.get(bot);
      if (!threads) { threads = []; marks.set(bot, threads); }
      for (const id of values) threads.push(id);
    }
    for (const bot of invalid) marks.delete(bot);
    const browsers = new Map<string, string>();
    for (const { bot, session } of db.prepare("SELECT bot, session FROM pending_browsers").iterate()) {
      if (typeof bot !== "string" || !marks.has(bot)) continue;
      if (!isTemporaryBrowserSessionId(session)) marks.delete(bot);
      else if (isTemporaryBrowserSession(session)) browsers.set(bot, session);
    }
    return Array.from(marks, ([botId, threadIds]) => {
      const temporaryBrowser = browsers.get(botId);
      return temporaryBrowser ? { botId, threadIds, temporaryBrowser } : { botId, threadIds };
    });
  } finally { db.close(); }
}

export function setOverflowBotDeletion(botId: string, threadIds: readonly string[] | null, temporaryBrowser?: string): void {
  const db = openOverflow(threadIds !== null);
  if (!db) return;
  try {
    db.exec("BEGIN IMMEDIATE");
    db.prepare("DELETE FROM pending_threads WHERE bot = ?").run(botId);
    db.prepare("DELETE FROM pending_browsers WHERE bot = ?").run(botId);
    if (threadIds !== null) {
      if (temporaryBrowser) db.prepare("INSERT INTO pending_browsers(bot, session) VALUES (?, ?)").run(botId, temporaryBrowser);
      const insert = db.prepare("INSERT INTO pending_threads(bot, part, ids) VALUES (?, ?, ?)");
      let part = 0, bytes = 2;
      let ids: string[] = [];
      for (const id of threadIds) {
        // Canonical IDs are ASCII. Count the quotes and comma with each ID.
        if (bytes + id.length + 3 > PENDING_FILE_CAP) {
          insert.run(botId, part++, JSON.stringify(ids));
          ids = []; bytes = 2;
        }
        ids.push(id); bytes += id.length + 3;
      }
      insert.run(botId, part, JSON.stringify(ids));
    }
    db.exec("COMMIT");
  } finally { db.close(); }
}
