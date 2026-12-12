import { useEffect, useState, type RefObject } from "react";

// One observer per margin, each with its own elements, so an element can be watched at two margins at once.
const observers = new Map<number, { observer: IntersectionObserver; watchers: Map<Element, (onScreen: boolean) => void> }>();

function watch(element: Element, onChange: (onScreen: boolean) => void, margin = 0): () => void {
  let watching = observers.get(margin);
  if (!watching) {
    const watchers = new Map<Element, (onScreen: boolean) => void>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) watchers.get(entry.target)?.(entry.isIntersecting);
      },
      // scrollMargin carries the margin into scrolling boxes (like the chat's), not only the window.
      margin ? ({ rootMargin: `${margin}px 0px`, scrollMargin: `${margin}px 0px` } as IntersectionObserverInit) : undefined,
    );
    watching = { observer, watchers };
    observers.set(margin, watching);
  }
  const { observer, watchers } = watching;
  watchers.set(element, onChange);
  observer.observe(element);
  return () => {
    watchers.delete(element);
    observer.unobserve(element);
  };
}

/** Whether the element is on screen: false until the browser says so, true where it cannot tell. */
export function useOnScreen(ref: RefObject<Element | null>): boolean {
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") return setOnScreen(true);
    return watch(element, setOnScreen);
  }, [ref]);
  return onScreen;
}

/** How far past the screen's edges an element still counts as near it. */
export const NEAR_SCREEN_MARGIN = 800;

/**
 * Whether `element` is within `NEAR_SCREEN_MARGIN` of the window's top and bottom now. True where it cannot tell: no
 * observer to say later, or an element with no box to place. One read of the element's box and nothing of its
 * ancestors, so it can be asked on every change of a block that is being written.
 */
export function nearScreenNow(element: Element): boolean {
  if (typeof IntersectionObserver === "undefined") return true;
  const box = element.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return true;
  return box.bottom >= -NEAR_SCREEN_MARGIN && box.top <= window.innerHeight + NEAR_SCREEN_MARGIN;
}

/** Calls `onNear` once, when the element comes within `NEAR_SCREEN_MARGIN` of the screen. Returns the cancel. */
export function whenNearScreen(element: Element, onNear: () => void): () => void {
  let stop = () => {};
  stop = watch(element, (near) => {
    if (!near) return;
    stop();
    onNear();
  }, NEAR_SCREEN_MARGIN);
  return stop;
}
