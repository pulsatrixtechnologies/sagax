// What is sealed outside messages.db (server/encryption/content-at-rest.ts)
// under the content keys: told when a setting or a key changes, when content
// changes hands, and asked before a key is destroyed.

export interface AtRestListener {
  changed(): void;
  /** These keys go (`owner`: that person is erased). Answers the ones that something which stays is still sealed under. */
  beforeErase?(owner: string | null, keyIds: readonly string[]): Iterable<string>;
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
/** Moves each time a key opens or a setting changes. */
export const atRestChanges = (): number => changes;

export function notifyAtRest(): void {
  changes++;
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
export function keysStillNeeded(owner: string | null, keyIds: readonly string[]): Set<string> {
  const needed = new Set<string>();
  for (const listener of listeners) {
    try { for (const id of listener.beforeErase?.(owner, keyIds) ?? []) needed.add(id); } catch { for (const id of keyIds) needed.add(id); }
  }
  return needed;
}
