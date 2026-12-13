// Whether the collapsed sidebar's notices are open. The rail button and the
// keyboard shortcut share this, so one state is said once. The expanded
// stack is always visible: the shortcut only moves focus there.
import { useSyncExternalStore } from "react";

let open = false;
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of listeners) listener();
}

export function noticesOpen(): boolean {
  return open;
}

export function toggleNotices(): void {
  open = !open;
  publish();
}

export function closeNotices(): void {
  if (!open) return;
  open = false;
  publish();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNoticesOpen(): boolean {
  return useSyncExternalStore(subscribe, noticesOpen, noticesOpen);
}

/** The rail opens its popover. The expanded stack moves focus onto the
 * cards, and the same key leaves them. Nothing happens when neither is shown. */
export function focusNotices(): void {
  const rail = document.querySelector<HTMLElement>("[data-sidebar-rail-notices]");
  if (rail) {
    toggleNotices();
    return;
  }
  const stack = document.querySelector<HTMLElement>("[data-sidebar-notice-stack]");
  if (!stack) return;
  const active = document.activeElement;
  if (active instanceof HTMLElement && stack.contains(active)) {
    active.blur();
    return;
  }
  const button = stack.querySelector<HTMLElement>("button");
  if (button) button.focus();
  else {
    stack.tabIndex = -1;
    stack.focus();
  }
}
