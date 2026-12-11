// The Library can open one file picker for its own conversation.
import { useSyncExternalStore } from "react";

const pickers = new Map<string, Set<() => void>>();
let snapshot: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function publish(): void {
  snapshot = new Set(pickers.keys());
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ReadonlySet<string> {
  return snapshot;
}

export function registerComposerAttach(botId: string, threadId: string, open: () => void): () => void {
  const key = JSON.stringify([botId, threadId]);
  const registered = pickers.get(key) ?? new Set<() => void>();
  const pick = () => open();
  registered.add(pick);
  if (registered.size === 1) {
    pickers.set(key, registered);
    publish();
  }
  return () => {
    if (!registered.delete(pick) || registered.size > 0) return;
    pickers.delete(key);
    publish();
  };
}

export function useComposerFilePicker(botId: string | undefined, threadId: string): (() => void) | undefined {
  const open = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!botId || !threadId) return undefined;
  const key = JSON.stringify([botId, threadId]);
  if (!open.has(key)) return undefined;
  return () => pickers.get(key)?.values().next().value?.();
}
