// Whether the in-conversation call bar is reduced to the header timer pill.
// One flag for the window: the bar, the header and the dock all read it.
import { useSyncExternalStore } from "react";

let folded = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function callBarFolded(): boolean {
  return folded;
}

export function setCallBarFolded(next: boolean): void {
  if (folded === next) return;
  folded = next;
  emit();
}

export function resetCallBarFolded(): void {
  setCallBarFolded(false);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCallBarFolded(): boolean {
  return useSyncExternalStore(subscribe, callBarFolded, callBarFolded);
}
