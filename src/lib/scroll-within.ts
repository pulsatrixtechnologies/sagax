import { scrollParent } from "./scroll-parent";

/** The transcript a jump moves: never the page or an outer frame. */
function innerScroller(target: HTMLElement): HTMLElement | null {
  const scroller = scrollParent(target);
  return !scroller || scroller === document.scrollingElement || scroller === document.body ? null : scroller;
}

/** Where `scroller` stands once `box` is in the middle of what its paddings leave. */
function centeredTop(scroller: HTMLElement, box: DOMRect): number {
  const style = getComputedStyle(scroller);
  const start = parseFloat(style.scrollPaddingTop) || 0;
  const end = parseFloat(style.scrollPaddingBottom) || 0;
  const center = scroller.getBoundingClientRect().top + (scroller.clientHeight + start - end) / 2;
  return Math.max(0, scroller.scrollTop + box.top + box.height / 2 - center);
}

/** Keep page and outer frames still when jumping to a search hit or citation. */
export function centerWithin(target: HTMLElement, behavior: ScrollBehavior, range?: Range) {
  const scroller = innerScroller(target);
  if (!scroller) return;
  scroller.scrollTo({ top: centeredTop(scroller, (range ?? target).getBoundingClientRect()), behavior });
}

/** Still frames, at its place, after which a jump has landed. */
const LANDED_FRAMES = 12;
/** A jump that still finds no rest by then is left where it is. */
const LANDING_MS = 3_000;
const TAKES_OVER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** Rows that were never drawn hold an estimated height. A jump draws the ones around its
 * target, which then take their real height and push it away: centre it again each time the
 * transcript comes to rest off its place. The reader's first gesture ends it.
 * `find` reads the target anew each time, as a re-render replaces it. */
export function holdCentered(find: () => { target: HTMLElement; range?: Range } | null): () => void {
  const first = find();
  const scroller = first && innerScroller(first.target);
  if (!scroller) return () => {};
  const until = performance.now() + LANDING_MS;
  let last = scroller.scrollTop;
  let still = 0;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const gesture of TAKES_OVER) window.removeEventListener(gesture, stop, true);
  };
  const step = () => {
    const found = find();
    if (!found || performance.now() > until) return stop();
    const now = scroller.scrollTop;
    still = Math.abs(now - last) < 0.5 ? still + 1 : 0;
    last = now;
    // a smooth scroll that starts late or is on its way is not interrupted
    if (still >= 4) {
      const end = scroller.scrollHeight - scroller.clientHeight;
      const top = Math.min(centeredTop(scroller, (found.range ?? found.target).getBoundingClientRect()), end);
      if (Math.abs(top - now) > 1) {
        scroller.scrollTo({ top, behavior: "instant" });
        still = 0;
        last = scroller.scrollTop;
      } else if (still >= LANDED_FRAMES) return stop();
    }
    frame = requestAnimationFrame(step);
  };
  for (const gesture of TAKES_OVER) window.addEventListener(gesture, stop, { capture: true, passive: true });
  frame = requestAnimationFrame(step);
  return stop;
}
