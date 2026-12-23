// Whether the call bar fits the header center. Width 0 means the column
// has not been measured yet, so the bar stays in the header.
import { useSyncExternalStore } from "react";

/** Content floor without push-to-talk (px). */
export const CALL_BAR_MIN_PX = 290;
/** Content floor with the push-to-talk button (px). */
export const CALL_BAR_PUSH_PX = 342;
/** Room the header keeps for its side controls (px). */
export const CALL_BAR_HEADER_RESERVE_PX = 128;

export function callBarFitsHeader(columnPx: number, push: boolean, availablePx = columnPx - CALL_BAR_HEADER_RESERVE_PX): boolean {
  if (columnPx <= 0) return true;
  const need = push ? CALL_BAR_PUSH_PX : CALL_BAR_MIN_PX;
  return availablePx >= need;
}

let columnPx = 0;
let centerPx: number | undefined;

// The header and dock must make the same decision, including when only
// the controls resize and the width of the conversation stays unchanged.
export function useCallBarFitsHeader(push: boolean): boolean {
  const fits = () => callBarFitsHeader(columnPx, push, centerPx);
  return useSyncExternalStore(subscribe, fits, fits);
}

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function callBarColumnPx(): number {
  return columnPx;
}

export function setCallBarColumnPx(next: number, center?: number): void {
  if (columnPx === next && centerPx === center) return;
  centerPx = center;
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
