import { drawRowsAhead, keepRowDrawn, letRowsRest } from "@/components/VirtualRow";
import { EASE, MOTION_MS } from "./motion";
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
/** Frames the rows along a glide get to be drawn before it leaves, while the reader's place stays on screen. */
const AHEAD_FRAMES = 15;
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
 * to it, on the compositor, once the rows along its way are drawn. The reader's first gesture
 * ends it where the thread then shows.
 * `find` reads the target anew each time, as a re-render replaces it. */
export function holdCentered(find: () => { target: HTMLElement; range?: Range } | null, glide = false): () => void {
  const first = find();
  const scroller = first && innerScroller(first.target);
  if (!scroller) return () => {};
  const thread = [...scroller.children].find((child) => child.contains(first.target))!;
  const threadTop = () => (thread.getBoundingClientRect().top - scroller.getBoundingClientRect().top) / zoomOf(scroller) + scroller.scrollTop;
  const origin = threadTop();
  /** How far the glide draws the thread from where it is scrolled. */
  const drawnOff = () => travel ? threadTop() - origin : 0;
  const ahead = new Set<HTMLElement>();
  let until = 0;
  let still = 0;
  let waited = 0;
  let frame = 0;
  let travel: Animation | undefined;
  let updates: MutationObserver | undefined;
  const stop = () => {
    cancelAnimationFrame(frame);
    updates?.disconnect();
    letRowsRest(ahead);
    if (landings.get(scroller) === settle) landings.delete(scroller);
    for (const gesture of TAKES_OVER) window.removeEventListener(gesture, stop, true);
    if (!travel || travel.playState === "finished") return;
    const top = scroller.scrollTop - drawnOff();
    travel.cancel();
    // the pane can already show another thread, whose place is not this jump's
    if (find()) scroller.scrollTo({ top, behavior: "instant" });
  };
  /** Where the target is centred; null once it is gone. */
  const place = () => {
    const found = find();
    if (!found) return null;
    const top = centeredTop(scroller, (found.range ?? found.target).getBoundingClientRect()) - drawnOff();
    return Math.max(0, Math.min(top, scroller.scrollHeight - scroller.clientHeight));
  };
  /** The way to the target's place, made at once. */
  const settle = () => {
    const top = place();
    if (top === null) return null;
    const before = scroller.scrollTop;
    if (Math.abs(top - before) <= 1) return 0;
    scroller.scrollTo({ top, behavior: "instant" });
    return scroller.scrollTop - before;
  };
  const step = (time: number) => {
    const moved = settle();
    if (moved === null || time > until) return stop();
    if (travel?.playState === "paused") travel.play();
    still = moved ? 0 : still + 1;
    if (still >= LANDED_FRAMES && (!travel || travel.playState === "finished")) return stop();
    frame = requestAnimationFrame(step);
  };
  const hold = (time: number) => {
    until = time + LANDING_MS;
    landings.set(scroller, settle);
  };
  const leave = (time: number) => {
    const top = place();
    if (top === null) return stop();
    const pane = scroller.clientHeight;
    const way = top - scroller.scrollTop;
    const from = Math.abs(way) > NEAR_PANES * pane ? Math.sign(way) * FAR_PANES * pane : way;
    // half a pane more on each side: rows that get smaller bring their neighbours in
    if (!drawRowsAhead(scroller, Math.min(top, top - from) - pane / 2, Math.max(top, top - from) + 1.5 * pane, ahead) && waited++ < AHEAD_FRAMES) {
      frame = requestAnimationFrame(leave);
      return;
    }
    hold(time);
    step(time);
    // gentler than the app's travel curve, which covers a pane in two or three frames
    if (Math.abs(from) > 1) travel = thread.animate?.({ transform: [`translateY(${from}px)`, "none"] }, { duration: MOTION_MS.enter, easing: EASE.inOutSoft });
    // it starts a frame later: the browser paints a thread in motion before all of it is ready
    travel?.pause();
  };
  // from the click on: a gesture made while the rows are drawn keeps the reader where they are
  for (const gesture of TAKES_OVER) window.addEventListener(gesture, stop, { capture: true, passive: true });
  // The target's row has no box of its own while it is focused. It would take one at its estimate,
  // the thread would get shorter than where it is scrolled, and the browser would pull it back.
  const own = first.target.closest<HTMLElement>(".transcript-row, [data-virtual-row]");
  if (own) keepRowDrawn(own, ahead);
  if (!glide) {
    hold(performance.now());
    // Rows above the target can resize after the last animation frame
    // callback. Settle the whole thread before the browser paints it.
    if (own && typeof MutationObserver !== "undefined") {
      updates = new MutationObserver(() => { if (settle()) still = 0; });
      updates.observe(thread, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
    }
  }
  frame = requestAnimationFrame(glide ? leave : step);
  return stop;
}
