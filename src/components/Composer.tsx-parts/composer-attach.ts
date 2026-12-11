// Which bots have a composer mounted that can take a file. The same effect
// that opens the file picker (useComposerQueue) registers the bot. The
// library reads this so "Add a file" shows only while that composer is open.
import { useSyncExternalStore } from "react";

const counts = new Map<string, number>();
let snapshot: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function publish(): void {
  const next = new Set(counts.keys());
  if (next.size === snapshot.size && [...next].every((id) => snapshot.has(id))) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

/** Count one mounted composer for this bot. The returned function drops it. */
export function registerComposerAttach(botId: string): () => void {
  counts.set(botId, (counts.get(botId) ?? 0) + 1);
  publish();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const next = (counts.get(botId) ?? 1) - 1;
    if (next <= 0) counts.delete(botId);
    else counts.set(botId, next);
    publish();
  };
}

export function composerAttachSnapshot(): ReadonlySet<string> {
  return snapshot;
}

export function subscribeComposerAttach(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while a composer for this bot is mounted and can take a file. */
export function useComposerCanTakeFile(botId: string | undefined): boolean {
  const open = useSyncExternalStore(subscribeComposerAttach, composerAttachSnapshot, composerAttachSnapshot);
  return Boolean(botId && open.has(botId));
}
