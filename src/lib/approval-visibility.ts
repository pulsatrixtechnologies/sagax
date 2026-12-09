import { useSyncExternalStore } from "react";

const counts = new Map<string, number>();
const listeners = new Set<() => void>();
let visible: ReadonlySet<string> = new Set();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useVisibleApprovals(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => visible, () => visible);
}

export function markApprovalVisible(threadId: string, messageId: string): () => void {
  const key = `${threadId}:${messageId}`;
  const previous = counts.get(key) ?? 0;
  counts.set(key, previous + 1);
  if (previous === 0) {
    visible = new Set([...visible, key]);
    listeners.forEach((listener) => listener());
  }
  return () => {
    const count = counts.get(key) ?? 0;
    if (count > 1) {
      counts.set(key, count - 1);
      return;
    }
    counts.delete(key);
    visible = new Set([...visible].filter((id) => id !== key));
    listeners.forEach((listener) => listener());
  };
}
