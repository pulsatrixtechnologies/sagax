// The ids the store keeps (bots, conversations, rooms) and the paths named
// after them, for anything that deletes by id (#5949).
//
// newId() makes a UUID; an imported bot keeps its own id of letters, digits,
// "_" and "-" (server/workspace-backup.ts checks a roster the same way). A
// file the server reads back and acts on by itself (bot-deletions.json) is
// held to the store's canonical form before any of its ids is used.
//
// On a file system that ignores case (macOS, Windows) "ABC" and "abc" name one
// folder: wherever an id decides what is deleted, ids are compared without
// regard to case (storeIdKey).
import { dirname, resolve } from "node:path";

/** A store id: letters, digits, "_" and "-", 1 to 128 of them. */
const STORE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function isStoreId(value: unknown): value is string {
  return typeof value === "string" && STORE_ID.test(value);
}

/** A store id in the form the store makes it: newId() is crypto.randomUUID()
 * (server/contracts.ts), lower case, so no capital letter. */
export function isCanonicalStoreId(value: unknown): value is string {
  return isStoreId(value) && value === value.toLowerCase();
}

/** What two ids are compared by where a folder is at stake: case ignored. */
export const storeIdKey = (id: string): string => id.toLowerCase();

export class UnsafeIdPathError extends Error {
  constructor(message = "Refused to delete by an id that could name a parent folder.") {
    super(message);
    this.name = "UnsafeIdPathError";
  }
}

/** Whether `id` can name one entry of a folder and nothing else: not empty,
 * no path separator or NUL, not a dot segment. */
export function isOneSegment(id: unknown): id is string {
  return typeof id === "string" && id !== "" && id !== "." && id !== ".." && !/[/\\\0]/.test(id);
}

/** `path`, built from `id` to name one entry of `parent` (a bot's folder, a
 * conversation's log), as given; a throw for an id that is not one segment,
 * or a path that does not resolve to an entry directly inside `parent`. Every
 * helper that deletes by a bot or conversation id goes through it first, so
 * no caller can delete `parent` itself or anything above it. */
export function idPathInside(parent: string, id: unknown, path: string): string {
  const base = resolve(parent);
  const target = resolve(path);
  if (!isOneSegment(id) || target === base || dirname(target) !== base) throw new UnsafeIdPathError();
  return path;
}
