// Content keys that wait to be destroyed (docs/content-encryption.md,
// "Erasure"): what of messages.db still holds one, and their destruction once
// nothing that stays is under them.
import type { DatabaseSync } from "node:sqlite";

import { sealedFieldKeyId } from "../encryption/content-crypto.ts";
import type { ContentKeyring } from "../encryption/content-keys.ts";
import { keysStillNeeded } from "./at-rest-listeners.ts";

/** What server/messages/message-db.ts gives. */
interface Host {
  /** The database is open. */
  opened(): boolean;
  db(): DatabaseSync;
  keyring(): ContentKeyring;
  writeFollowups(work: (connection: DatabaseSync) => void): void;
  /** Whose a thread is now, null once it is gone. Throws while that cannot be told. */
  placedOwner(threadId: string): string | null;
  /** This key opens, and the thread has one for new rows. */
  sealable(keyId: string, threadId: string): boolean;
  resealThreadRows(threadId: string): void;
  /** `rows` messages went with these keys. */
  dropped(keyIds: readonly string[], rows: number): void;
}

export function createKeysSetAside({ opened, db, keyring, writeFollowups, placedOwner, sealable, resealThreadRows, dropped }: Host) {
  /** The threads with a row or a queued follow-up under each of `keyIds`. */
  function threadsUnder(keyIds: readonly string[]): Map<string, Set<string>> {
    const out = new Map(keyIds.map((id) => [id, new Set<string>()]));
    for (const row of db().prepare(`SELECT DISTINCT key_id, thread_id FROM messages WHERE key_id IN (${keyIds.map(() => "?").join(", ")})`).all(...keyIds) as Array<{ key_id: string; thread_id: string }>) out.get(row.key_id)!.add(row.thread_id);
    for (const row of db().prepare("SELECT thread_id, payload FROM chat_followups").all() as Array<{ thread_id: string; payload: string }>) out.get(sealedFieldKeyId(row.payload) ?? "")?.add(row.thread_id);
    return out;
  }

  /** What of messages.db stays (a conversation that is there, not `erased`'s) and cannot leave `keyIds` now: the keys,
   * and the threads. A row that does not open with its own key either is damaged: it holds nothing back. */
  function rowsHolding(keyIds: readonly string[], erased: string | null): { keys: Set<string>; threads: Set<string> } {
    const keys = new Set<string>();
    const threads = new Set<string>();
    const stays = (threadId: string) => { try { const owner = placedOwner(threadId); return owner !== null && owner !== erased; } catch { return true; } };
    for (const [keyId, under] of threadsUnder(keyIds)) {
      // a key a vault reset retired does not open again on its own: nothing waits for it
      if (!keyring().withParents([keyId]).size) continue;
      for (const threadId of under) {
        if (!stays(threadId)) continue;
        if (sealable(keyId, threadId)) resealThreadRows(threadId);
        else { keys.add(keyId); threads.add(threadId); }
      }
    }
    return { keys, threads };
  }

  /** Whether a key waits to be destroyed. */
  function anyKeySetAside(): boolean {
    return opened() && keyring().keysSetAside().length > 0;
  }

  /** The keys set aside (a thread's at a change of hands, an erased person's) go once nothing that stays is under them;
   * tried again after an at-rest pass. What is there now stays, whoever owns it: a person erased, then back, keeps what
   * they made since. `threadIds`: only the own keys of these. */
  function destroyKeysSetAside(threadIds?: readonly string[]): void {
    const aside = opened() ? keyring().keysSetAside().filter((key) => !threadIds || (key.threadId !== null && threadIds.includes(key.threadId))) : [];
    if (!aside.length) return;
    const keyIds = aside.map((key) => key.keyId);
    const threads = aside.flatMap((key) => key.threadId ?? []);
    const held = rowsHolding(keyIds, null);
    const needed = keysStillNeeded(keyIds, { owner: null, ...(threads.length === aside.length ? { threads } : {}), erased: new Map(aside.flatMap((key) => (key.erased ? [[key.keyId, key.erased] as const] : []))) });
    dropKeys(keyIds, keyring().withParents([...held.keys, ...needed]), held.threads);
  }

  /** What of messages.db is under `keyIds` goes, except in the conversations `keep`; so do the keys not `needed`. */
  function dropKeys(keyIds: readonly string[], needed: ReadonlySet<string>, keep: ReadonlySet<string>): { keys: number; rows: number } {
    const placeholders = keyIds.map(() => "?").join(", ");
    const goes = keyIds.filter((id) => !needed.has(id));
    let rows = 0;
    writeFollowups((connection) => {
      connection.exec("PRAGMA secure_delete = ON");
      try {
        rows = Number(connection.prepare(`DELETE FROM messages WHERE key_id IN (${placeholders}) AND thread_id NOT IN (SELECT value FROM json_each(?))`).run(...keyIds, JSON.stringify([...keep])).changes);
        connection.prepare(`DELETE FROM memory_files WHERE key_id IN (${placeholders})`).run(...keyIds);
        connection.prepare(`DELETE FROM thread_keys WHERE key_id IN (${placeholders})`).run(...keyIds);
        keyring().destroyKeys(goes);
      } finally { connection.exec("PRAGMA secure_delete = OFF"); }
    });
    dropped(keyIds, rows);
    return { keys: goes.length, rows };
  }

  return { threadsUnder, rowsHolding, anyKeySetAside, destroyKeysSetAside, dropKeys };
}
