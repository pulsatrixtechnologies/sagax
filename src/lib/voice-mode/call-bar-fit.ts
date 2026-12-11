// Whether the call bar fits the header center. Width 0 means the column
// has not been measured yet, so the bar stays in the header.
import { useSyncExternalStore } from "react";

/** Content floor without push-to-talk (px). */
export const CALL_BAR_MIN_PX = 290;
/** Content floor with the push-to-talk button (px). */
export const CALL_BAR_PUSH_PX = 342;
/** Room the header keeps for its side controls (px). */
export const CALL_BAR_HEADER_RESERVE_PX = 128;

export function callBarFitsHeader(columnPx: number, push: boolean): boolean {
  if (columnPx <= 0) return true;
  const need = push ? CALL_BAR_PUSH_PX : CALL_BAR_MIN_PX;
  return columnPx - CALL_BAR_HEADER_RESERVE_PX >= need;
}

let columnPx = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function callBarColumnPx(): number {
  return columnPx;
}

export function setCallBarColumnPx(next: number): void {
  if (columnPx === next) return;
  columnPx = next;
  emit();
}

export function resetCallBarColumnPx(): void {
  setCallBarColumnPx(0);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCallBarColumnPx(): number {
  return useSyncExternalStore(subscribe, callBarColumnPx, callBarColumnPx);
}
