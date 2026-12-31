// What is sealed outside messages.db (server/encryption/content-at-rest.ts)
// under the content keys: told when a setting or a key changes, when content
// changes hands, and asked before a key is destroyed.

export interface KeysToGo {
  /** that person is erased; null: what is there now stays, whoever owns it */
  owner: string | null;
  /** conversations' own keys: only their logs can be under them */
  threads?: readonly string[];
  /** keys set aside when their owner was erased: that owner */
  erased?: ReadonlyMap<string, string>;
}

export interface AtRestListener {
  changed(): void;
  /** These keys go. Answers the ones that something which stays is still sealed under. */
  beforeErase?(keyIds: readonly string[], going: KeysToGo): Iterable<string>;
  /** threads (and bots) whose content takes another key now */
  moved?(threadIds: readonly string[], botIds: readonly string[]): void;
}

const listeners = new Set<AtRestListener>();

/** server/encryption/content-at-rest.ts registers itself here. */
export function onContentAtRest(listener: AtRestListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let changes = 0;
/** Moves each time a key opens or a setting changes, never for content that changes hands. */
export const atRestChanges = (): number => changes;

export function notifyAtRest(keysChanged: boolean): void {
  if (keysChanged) changes++;
  for (const listener of listeners) {
    try { listener.changed(); } catch { /* a listener never breaks a key change */ }
  }
}

export function notifyMoved(threadIds: readonly string[], botIds: readonly string[]): void {
  for (const listener of listeners) {
    try { listener.moved?.(threadIds, botIds); } catch { /* the migration finishes what this could not */ }
  }
}

/** The keys among `keyIds` that cannot go yet. A listener that fails keeps them all: a kept key is
 * destroyed at a later try, a destroyed one never comes back. */
export function keysStillNeeded(keyIds: readonly string[], going: KeysToGo): Set<string> {
  const needed = new Set<string>();
  for (const listener of listeners) {
    try { for (const id of listener.beforeErase?.(keyIds, going) ?? []) needed.add(id); } catch { for (const id of keyIds) needed.add(id); }
  }
  return needed;
}
