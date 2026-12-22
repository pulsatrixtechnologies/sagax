// How a small anchored popover (a dropdown under a header button, the menus at
// the foot of the sidebar) gets out of the way: Escape, or a press anywhere
// outside it. There is deliberately no invisible full-window backdrop — a
// backdrop swallows the very click the user aimed at something else, so the
// first click only closes the menu and a second one is needed.
import { useEffect, useRef, type RefObject } from "react";
import { imeComposing } from "@/lib/ime-composing";

/** Escape closes the popover unless something closer to the user already
 * handled it — an editor closing its own suggestion list, an IME composing. */
export function popoverClosesOnKey(event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "isComposing" | "keyCode">): boolean {
  return event.key === "Escape" && !event.defaultPrevented && !imeComposing(event);
}

type Containing = { contains(target: unknown): boolean };

/** A press closes the popover when it lands outside it. The guided tour's
 * card floats outside every menu but is talking about it, so it never counts. */
export function popoverClosesOnPointer(target: EventTarget | null, root: Containing | null): boolean {
  if (!target || !root) return false;
  const closest = (target as Partial<Element>).closest;
  if (typeof closest === "function" && closest.call(target, "[data-tour-card]")) return false;
  return !root.contains(target);
}

/** How long a released press may still take to produce its click before it
 * counts as a press without one (a long press, a secondary button). */
const CLICK_WAIT_MS = 300;

/** Calls `then` once the press now going on has ended and moved focus where
 * it was going to. A touch sends its mousedown, the event that moves focus,
 * after the finger lifts, so neither a frame after pointerdown nor pointerup
 * is late enough: wait for the click, or for a cancelled press. */
export function afterPress(then: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ends = ["click", "pointercancel"] as const;
  const done = () => {
    clearTimeout(timer);
    for (const type of ends) window.removeEventListener(type, done, true);
    window.removeEventListener("pointerup", released, true);
    setTimeout(then, 0);
  };
  const released = () => { timer = setTimeout(done, CLICK_WAIT_MS); };
  for (const type of ends) window.addEventListener(type, done, true);
  window.addEventListener("pointerup", released, true);
}

/** Bound only while `open`; `rootRef` wraps both the trigger and the popover,
 * so pressing the trigger is left to its own toggle. `onPress`, when given,
 * runs instead of `close` for a press outside. */
export function usePopoverDismiss(open: boolean, rootRef: RefObject<Containing | null>, close: () => void, onPress?: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (!popoverClosesOnKey(event)) return;
      event.preventDefault();
      closeRef.current();
    };
    const onDown = (event: PointerEvent) => {
      if (popoverClosesOnPointer(event.target, rootRef.current)) (pressRef.current ?? closeRef.current)();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open, rootRef]);
}
