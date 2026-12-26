import { useSyncExternalStore } from "react";
import { trackPointer } from "open-bot-avatar/dom";

// One wake-up for the list. Keep tracking through the first pointer event,
// even when none of the resting shapes is subscribed to the frame clock.
const listeners = new Set<() => void>();
let timer: number | undefined;
let release: (() => void) | undefined;
const moving = () => timer !== undefined;
const inactive = () => false;
const skip = () => () => {};
function rest() {
  if (!moving()) return;
  window.clearTimeout(timer);
  timer = undefined;
  listeners.forEach((notify) => notify());
}
function wake() {
  if (document.hidden) return;
  const wasMoving = moving();
  window.clearTimeout(timer);
  timer = window.setTimeout(rest, 500);
  if (!wasMoving) listeners.forEach((notify) => notify());
}
function subscribe(notify: () => void) {
  if (!listeners.size) {
    release = trackPointer();
    window.addEventListener("pointermove", wake, { passive: true });
    window.addEventListener("pointerdown", wake, { passive: true });
    document.addEventListener("visibilitychange", rest);
  }
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (listeners.size) return;
    window.removeEventListener("pointermove", wake);
    window.removeEventListener("pointerdown", wake);
    document.removeEventListener("visibilitychange", rest);
    release?.();
    release = undefined;
    rest();
  };
}

export function useShapePointer(active: boolean) {
  return useSyncExternalStore(active ? subscribe : skip, active ? moving : inactive, inactive);
}
