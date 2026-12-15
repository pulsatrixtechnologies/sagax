// What keeps another release away from bot-registry.db (#8007).
//
// Once the rows hold the roster, bots.json is a short marker: valid JSON
// that is not a list. Every release since #1712 reads such a file as
// unreadable: no bots, no save, no first-run seed. An older release pointed
// at the folder stops there, and never writes a list that a later start
// would import over the rows. The marker itself is never imported.
// PRAGMA user_version names the index's schema: a release that finds a newer
// one reads nothing and writes nothing.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { writeFileAtomic } from "../atomic.ts";

/** The schema of bot-registry.db this release reads and writes. */
export const REGISTRY_VERSION = 1;

const MARKER_FORMAT = "sagax.bot-registry-marker";

export const REGISTRY_MARKER_TEXT = `${JSON.stringify({
  format: MARKER_FORMAT,
  note: "Saved bots and their conversations are in bot-registry.db. This file only keeps an older release from reading or writing an old copy of them. Do not edit it.",
}, null, 2)}\n`;

/** Thrown when the index beside the marker is missing or never held a roster. */
export const MISSING_INDEX = "the saved bots index (bot-registry.db) is missing or empty beside its bots.json marker";

/** bots.json is the marker, never a roster to import. */
export function isRegistryMarker(file: string): boolean {
  if (!existsSync(file)) return false;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 4096) return false;
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof value === "object" && value !== null && (value as { format?: unknown }).format === MARKER_FORMAT;
  } catch {
    return false;
  }
}

export function writeRegistryMarker(file: string): void {
  writeFileAtomic(file, REGISTRY_MARKER_TEXT, { mode: 0o600 });
}

/** The schema version (PRAGMA user_version) of an open database, refused above
 * `ceiling` before anything reads or writes it. The one read for both
 * databases (#5898): bot-registry.db below, and runtime.db
 * (server/runtime/store.ts), each with its own number. A caller reads it
 * before any other PRAGMA. */
export function databaseVersion(db: DatabaseSync, name: string, ceiling: number): number {
  const version = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  if (version > ceiling) throw new Error(`${name} was written by a newer release (version ${version}); update Sagax to open it`);
  return version;
}

/** The schema version of an open index. A newer one is refused before anything reads or writes it. */
export function registryVersion(db: DatabaseSync): number {
  return databaseVersion(db, "bot-registry.db", REGISTRY_VERSION);
}
