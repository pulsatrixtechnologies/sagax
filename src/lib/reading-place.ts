import { captureTranscriptPosition, restoreTranscriptPosition, type TranscriptPosition } from "@/lib/transcript-position";

// Where a transcript was last read, kept through a layout change. When the
// content gets shorter (the grips of Customize leave every message at once),
// the browser pulls the scroller up to the new end before anyone can measure
// what changed above the reader. Whoever then moves the scroller by a change
// has to start from the place that was read, not from that end.
const places = new WeakMap<Element, number>();

const end = (scroller: Element) => scroller.scrollHeight - scroller.clientHeight;

/** The place read: the current one, or the one the browser just pulled the scroller from. */
export function readingTop(scroller: Element): number {
  const now = scroller.scrollTop;
  return end(scroller) - now < 1 ? Math.max(now, places.get(scroller) ?? now) : now;
}

/** Whether the browser, not the reader, brought the scroller to its end. */
export function pulledToEnd(scroller: Element): boolean {
  return readingTop(scroller) - scroller.scrollTop >= 1;
}

/** The scroller rests where it is now. */
export function settleReadingPlace(scroller: Element): void {
  places.set(scroller, scroller.scrollTop);
}

/** Move the scroller with a change of the content above the reader. The place
 * is kept even when the content is still too short to show it. */
export function moveReadingPlace(scroller: Element, top: number): void {
  scroller.scrollTop = top;
  places.set(scroller, top);
}

// Customize redraws every message and puts it back on the way out: a long
// reply can wrap to another height, and the place is then lost on the way in.
// The message read on entry is kept and given back on exit. A reader who
// scrolls meanwhile drops it: the one they read just before leaving counts.
interface Hold {
  position: TranscriptPosition;
  message: Element;
  offset: number;
  returning: boolean;
  release: () => void;
}
const holds = new Map<Element, Hold>();
const SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "]);
/** Frames the messages take to get their own size back. */
const RETURN_FRAMES = 20;

/** A message with less than this left at the top of the pane is fading out: the next one is read. */
const TOP_FADE = 60;

const offsetOf = (scroller: Element, message: Element) =>
  message.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

/** Keep the message each open conversation is read at, unless one is still kept. */
export function holdReadingPlaces(): void {
  for (const scroller of document.querySelectorAll("[data-transcript-viewport]")) {
    const kept = holds.get(scroller);
    if (kept && !kept.returning) continue;
    kept?.release();
    const position = captureTranscriptPosition(scroller);
    const edge = scroller.getBoundingClientRect().top;
    const message = [...scroller.querySelectorAll("[data-chat-bubble]")].find((node) => node.getBoundingClientRect().bottom > edge + TOP_FADE);
    // A reader who follows the end is kept there by bottom-follow.
    if (!position || position.following || !message) continue;
    const release = () => {
      holds.delete(scroller);
      for (const type of ["wheel", "touchmove", "pointerdown"]) scroller.removeEventListener(type, scrolled);
      window.removeEventListener("keydown", scrolled);
    };
    const scrolled = (event: Event) => {
      if (event instanceof KeyboardEvent && (event.defaultPrevented || !SCROLL_KEYS.has(event.key))) return;
      // On the pane itself, a press takes the scrollbar.
      if (event.type === "pointerdown" && event.target !== scroller) return;
      release();
    };
    for (const type of ["wheel", "touchmove", "pointerdown"]) scroller.addEventListener(type, scrolled, { passive: true });
    window.addEventListener("keydown", scrolled);
    holds.set(scroller, { position, message, offset: offsetOf(scroller, message), returning: false, release });
  }
}

/** While a kept place is being given back, put its message where it was. */
export function returnToHeldPlace(scroller: Element): boolean {
  const hold = holds.get(scroller);
  if (!hold?.returning || !hold.message.isConnected) return false;
  const by = offsetOf(scroller, hold.message) - hold.offset;
  if (Math.abs(by) >= 0.5) moveReadingPlace(scroller, scroller.scrollTop + by);
  return true;
}

/** Give the kept places back while the messages get their own size again. */
export function returnHeldPlaces(): void {
  for (const [scroller, hold] of holds) {
    hold.returning = true;
    // The place is found first, so the restored position is already the right one.
    returnToHeldPlace(scroller);
    if (!scroller.isConnected || !restoreTranscriptPosition(scroller, { ...hold.position, top: scroller.scrollTop })) {
      hold.release();
      continue;
    }
    let frames = RETURN_FRAMES;
    const step = () => {
      if (holds.get(scroller) !== hold) return;
      // Dropped at the start of a frame, never after a move in it: the rows
      // measured at the end of that frame would count the same change again.
      if (frames-- === 0) return hold.release();
      returnToHeldPlace(scroller);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}
