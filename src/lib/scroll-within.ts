import { MOTION_MS } from "./motion";
import { scrollParent } from "./scroll-parent";

/** The transcript a jump moves: never the page or an outer frame. */
function innerScroller(target: HTMLElement): HTMLElement | null {
  const scroller = scrollParent(target);
  return !scroller || scroller === document.scrollingElement || scroller === document.body ? null : scroller;
}

/** A page the text size zooms measures its boxes in window pixels, and scrolls in its own. */
const zoomOf = (scroller: HTMLElement) => scroller.currentCSSZoom ?? 1;

/** Where `scroller` stands once `box` is in the middle of what its paddings leave, or at the
 * start of it when it is taller. The top padding is the room of the header floating over the
 * thread: a bar shown above the thread (the pinned message) already moved it that much lower. */
function centeredTop(scroller: HTMLElement, box: DOMRect): number {
  const style = getComputedStyle(scroller);
  const zoom = zoomOf(scroller);
  const bars = scroller.parentElement?.parentElement?.querySelector(":scope > .chat-banners")?.getBoundingClientRect().height ?? 0;
  const height = box.height / zoom;
  const start = Math.max(0, (parseFloat(style.scrollPaddingTop) || 0) - bars / zoom);
  const end = parseFloat(style.scrollPaddingBottom) || 0;
  const room = scroller.clientHeight - start - end;
  const above = start + Math.max(0, (room - height) / 2);
  return Math.max(0, scroller.scrollTop + (box.top - scroller.getBoundingClientRect().top) / zoom - above);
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
/** In heights of the pane: a target this near is glided to from where the reader is, a farther one from `FAR_PANES` away. */
const NEAR_PANES = 1.5;
const FAR_PANES = 1;
const TAKES_OVER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

const landings = new WeakMap<Element, () => void>();

/** Rows changed height in a transcript: when a jump is landing there, its target goes back to
 * its place before the frame is painted. False when none is. */
export function keepLanding(scroller: Element): boolean {
  const settle = landings.get(scroller);
  settle?.();
  return Boolean(settle);
}

/** Brings a target to the middle of its transcript and holds it there until the thread rests.
 * Rows that were never drawn hold an estimated height: a jump draws the ones around its target,
 * which then take their real height and push it away. A smooth scroll of the browser ends at the
 * first of those changes, so the scroll itself is immediate and `glide` moves the drawn thread
 * to it, on the compositor. The reader's first gesture ends it where the thread then shows.
 * `find` reads the target anew each time, as a re-render replaces it. */
export function holdCentered(find: () => { target: HTMLElement; range?: Range } | null, glide = false): () => void {
  const first = find();
  const scroller = first && innerScroller(first.target);
  if (!scroller) return () => {};
  const thread = [...scroller.children].find((child) => child.contains(first.target))!;
  const threadTop = () => (thread.getBoundingClientRect().top - scroller.getBoundingClientRect().top) / zoomOf(scroller) + scroller.scrollTop;
  const origin = threadTop();
  /** How far the glide draws the thread from where it is scrolled. */
  const drawnOff = () => threadTop() - origin;
  let until = Infinity;
  let still = 0;
  let frame = 0;
  let travel: Animation | undefined;
  const stop = () => {
    cancelAnimationFrame(frame);
    if (landings.get(scroller) === settle) landings.delete(scroller);
    for (const gesture of TAKES_OVER) window.removeEventListener(gesture, stop, true);
    if (!travel || travel.playState === "finished") return;
    const top = scroller.scrollTop - drawnOff();
    travel.cancel();
    // the pane can already show another thread, whose place is not this jump's
    if (find()) scroller.scrollTo({ top, behavior: "instant" });
  };
  /** The way to the target's place, made at once. */
  const settle = () => {
    const found = find();
    if (!found) return null;
    const before = scroller.scrollTop;
    const centered = centeredTop(scroller, (found.range ?? found.target).getBoundingClientRect()) - (travel ? drawnOff() : 0);
    const top = Math.max(0, Math.min(centered, scroller.scrollHeight - scroller.clientHeight));
    if (Math.abs(top - before) <= 1) return 0;
    scroller.scrollTo({ top, behavior: "instant" });
    return scroller.scrollTop - before;
  };
  const step = (time: number) => {
    const moved = settle();
    if (moved === null || time > until) return stop();
    if (until === Infinity) {
      until = time + LANDING_MS;
      if (glide && moved) {
        const pane = scroller.clientHeight;
        const from = Math.abs(moved) > NEAR_PANES * pane ? Math.sign(moved) * FAR_PANES * pane : moved;
        // gentler than the app's travel curve, which covers a pane in two or three frames
        travel = thread.animate?.({ transform: [`translateY(${from}px)`, "none"] }, { duration: MOTION_MS.enter, easing: "ease-in-out" });
        // it leaves once the rows around its start are drawn, a frame later
        travel?.pause();
      }
    } else if (travel?.playState === "paused") travel.play();
    still = moved ? 0 : still + 1;
    if (still >= LANDED_FRAMES && (!travel || travel.playState === "finished")) return stop();
    frame = requestAnimationFrame(step);
  };
  landings.set(scroller, settle);
  for (const gesture of TAKES_OVER) window.addEventListener(gesture, stop, { capture: true, passive: true });
  frame = requestAnimationFrame(step);
  return stop;
}
