// The note a memory or skill write leaves for the offline brief (#6579).
//
// The brief is rebuilt when a bot changes: its record (the store's own
// change events), its memory files (MEMORY.md, RULES.md and the topic
// edits) and its assigned skills. Those last writes happen in modules the
// brief imports, so they cannot import the brief back; they note the write
// here and the brief listens. No module outside this one is a dependency
// of the others.

type Listener = (botId: string) => void;

const listeners = new Set<Listener>();

/** Listen for every noted write. Returns the unsubscribe. */
export function onOfflineBriefNote(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A memory or skill file of one bot just changed. A throwing listener
 * never breaks the write that noted it. */
export function noteOfflineBriefWrite(botId: string): void {
  for (const listener of Array.from(listeners)) {
    try { listener(botId); } catch { /* the brief is a store of facts, never a source */ }
  }
}
