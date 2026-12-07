// #4416: the model list each key's own account offers, read live and kept
// per key. The key itself is never stored: a one-way fingerprint names the
// entry. A failed or empty lookup keeps the last good list for that key.
// #6256: that kept list is marked, and a key nothing was ever read for can
// serve an empty list with the reason instead of the written one.
import { createHash } from "node:crypto";

import type { ModelCatalog } from "../contracts.ts";

/** How long a key's list serves before the next view reads it again. */
export const KEY_MODEL_CATALOG_TTL_MS = 10 * 60_000;

/** How many keys keep a list. Past it, the key used least recently drops
 * out (a replaced or removed key is never read again). */
export const KEY_MODEL_CATALOG_MAX_KEYS = 64;

export interface KeyModelCatalogs {
  /** The list `key`'s account offers: a fresh one at once, a stale one at
   * once while it is read again behind, and the first one waited for. */
  forKey(key: string, read: () => Promise<ModelCatalog | null>): Promise<ModelCatalog>;
}

export function keyFingerprint(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 32);
}

/** #6256: the last good list kept for a key between reads. */
export interface KeyModelStore {
  read(key: string): ModelCatalog | null;
  write(key: string, catalog: ModelCatalog): void;
}

export function createKeyModelCatalogs(options: {
  fallback: () => ModelCatalog;
  ttlMs?: number;
  now?: () => number;
  maxKeys?: number;
  /** Last good list on disk. A failed first read of this process serves it. */
  store?: KeyModelStore;
  /** Why the last read failed. Absent: a failure is not named. */
  issueFor?: () => ModelCatalog["issue"];
  /** A key nothing was ever read for serves an empty list with the reason,
   * not the written fallback. The picker stays empty (#6256). */
  emptyWhenUnread?: boolean;
}): KeyModelCatalogs {
  const ttl = options.ttlMs ?? KEY_MODEL_CATALOG_TTL_MS;
  const maxKeys = Math.max(1, options.maxKeys ?? KEY_MODEL_CATALOG_MAX_KEYS);
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();
  const refresh = (entry: Entry, read: () => Promise<ModelCatalog | null>): Promise<ModelCatalog | null> => {
    if (entry.pending) return entry.pending;
    entry.pending = read()
      .then((next) => (next && next.options.length ? next : null))
      .catch(() => null)
      .then((next) => {
        if (next) {
          entry.catalog = unmarked(next);
          entry.fromLive = true;
          entry.issue = undefined;
          options.store?.write(entry.key, entry.catalog);
        } else {
          const reason = options.issueFor?.() ?? (options.emptyWhenUnread ? "unreachable" : undefined);
          if (reason) {
            entry.issue = reason;
            if (!entry.catalog) {
              const kept = options.store?.read(entry.key) ?? null;
              if (kept && kept.options.length) entry.catalog = unmarked(kept);
            }
            if (entry.catalog) entry.fromLive = false;
          }
        }
        entry.at = now();
        entry.pending = undefined;
        return entry.catalog;
      });
    return entry.pending;
  };
  return {
    async forKey(key, read) {
      const id = keyFingerprint(key);
      let entry = entries.get(id);
      if (!entry) {
        entry = { key, catalog: null };
        entries.set(id, entry);
      }
      // Most recent last: a Map keeps insertion order, so the first key is
      // the one used least recently.
      entries.delete(id);
      entries.set(id, entry);
      while (entries.size > maxKeys) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      if (entry.at !== undefined && now() - entry.at < ttl) return served(entry, options);
      if (entry.catalog) {
        void refresh(entry, read);
        return served(entry, options);
      }
      await refresh(entry, read);
      return served(entry, options);
    },
  };
}

interface Entry {
  key: string;
  catalog: ModelCatalog | null;
  /** When the last read ended; absent before the first. */
  at?: number;
  /** True when `catalog` came from a read that answered in this process. */
  fromLive?: boolean;
  /** Why the last read failed (#6256). */
  issue?: ModelCatalog["issue"];
  pending?: Promise<ModelCatalog | null>;
}

function unmarked(catalog: ModelCatalog): ModelCatalog {
  if (catalog.kept === undefined && catalog.issue === undefined) return catalog;
  const next = { ...catalog };
  delete next.kept;
  delete next.issue;
  return next;
}

/** A live answer as that read left it. A list kept from before this read is
 * named `kept: "last"` with the reason the refresh failed. Nothing kept, and
 * the caller asked for an empty unread list: no rows, and the reason. */
function served(entry: Entry, options: { fallback: () => ModelCatalog; emptyWhenUnread?: boolean; issueFor?: () => ModelCatalog["issue"] }): ModelCatalog {
  if (!entry.catalog) {
    if (options.emptyWhenUnread) return { default: "", options: [], issue: options.issueFor?.() ?? entry.issue ?? "unreachable" };
    return options.fallback();
  }
  if (entry.fromLive && entry.issue === undefined) return entry.catalog;
  return {
    ...entry.catalog,
    ...(entry.issue ? { issue: entry.issue } : {}),
    ...(entry.fromLive ? {} : { kept: "last" as const }),
  };
}
