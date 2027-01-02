import { useLayoutEffect, useRef, type RefObject } from "react";
import { moveReadingPlace } from "@/lib/reading-place";

/** Subpixel slack for "at the rest position" — not a magnet zone. A larger
 * value used to re-pin follow ~48px early and then jump the pane to the end. */
export const BOTTOM_FOLLOW_THRESHOLD = 4;

/**
 * Resume automatic bottom-follow only when the reader is already at the
 * rest position and still moving toward it. Re-pinning must not imply a
 * snap; the scroll effect follows new content, it does not yank the viewport.
 */
export function shouldResumeBottomFollow({
  following,
  previousScrollTop,
  scrollTop,
  distanceFromBottom,
}: {
  following: boolean;
  previousScrollTop: number;
  scrollTop: number;
  distanceFromBottom: number;
}): boolean {
  return !following && scrollTop > previousScrollTop && distanceFromBottom < BOTTOM_FOLLOW_THRESHOLD;
}

const READER_OPENS = "sagax:reader-opens";

/** The reader opens something inside a row: the pane stops following its end,
 * which would carry what they just opened out of view (#10173). */
export function readerOpens(element: Element | null): void {
  element?.dispatchEvent(new CustomEvent(READER_OPENS, { bubbles: true }));
}

/** Calls `leave` when something is opened in the pane by {@link readerOpens}. */
export function useReaderOpens(scrollRef: RefObject<HTMLElement | null>, leave: () => void): void {
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.addEventListener(READER_OPENS, leave);
    return () => scroller.removeEventListener(READER_OPENS, leave);
  });
}

const BAR_HELD = "sagax:bar-held";

/** The reader takes (or lets go of) the thumb drawn over `scroller`. It does
 * not bubble: the bar of a table inside the conversation is not its own. */
export function barHeld(scroller: Element, held: boolean): void {
  scroller.dispatchEvent(new CustomEvent(BAR_HELD, { detail: held }));
}

/** A press on the bar shorter than this, that moved nothing, is a click. */
export const BAR_CLICK_MS = 500;

/** A held bar keeps the pane where it is: the reply being written goes on
 * below (#10866). Let go of at the end, the pane follows it again. So does a
 * click by a reader who was following: they took the bar nowhere, and the
 * lines written under the click are not their own scroll away. */
export function useBarHeld(
  scrollRef: RefObject<HTMLElement | null>,
  setFollow: (next: boolean) => void,
  followingRef: RefObject<boolean>,
  smoothRef: RefObject<boolean>,
): void {
  // Kept across renders: the listener is set again at each one.
  const press = useRef<{ at: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onHeld = (event: Event) => {
      if ((event as CustomEvent<boolean>).detail) {
        press.current = followingRef.current ? { at: event.timeStamp, top: scroller.scrollTop } : null;
        setFollow(false);
        return;
      }
      const from = press.current;
      press.current = null;
      const clicked = from !== null && event.timeStamp - from.at < BAR_CLICK_MS && Math.abs(scroller.scrollTop - from.top) <= 1;
      if (!clicked && !atEnd(scroller)) return;
      setFollow(true);
      // The reply may be over: no later growth would close the gap.
      if (clicked) followBottomGrowth(scroller, true, smoothRef.current);
    };
    scroller.addEventListener(BAR_HELD, onHeld);
    return () => scroller.removeEventListener(BAR_HELD, onHeld);
  });
}

interface BottomFollowScroller {
  scrollHeight: number;
  scrollTop?: number;
  clientHeight?: number;
  scrollTo(options?: ScrollToOptions): void;
}

/** Glide while a live reply is on screen and the reader has not asked for less motion. */
export function smoothBottomFollow(streaming: boolean, reduced: boolean): boolean {
  return streaming && !reduced;
}

/** Closes a gap under the snap share in about a second, then stops on the last line. */
const CHASE_RATE = 8;
const MAX_CHASE_FRAMES = 120;
const SNAP_SHARE = 0.75;

interface Chase {
  pos: number;
  before?: number;
  frames: number;
  raf: number;
}

const chases = new WeakMap<object, Chase>();

function devicePixel(): number {
  if (typeof window === "undefined" || !window.devicePixelRatio) return 1;
  return 1 / window.devicePixelRatio;
}

function raf(step: FrameRequestCallback): number {
  return typeof requestAnimationFrame === "function" ? requestAnimationFrame(step) : 0;
}

/** Stop a glide. A reader who takes the scroller, or a jump, owns the next move. */
export function haltBottomChase(scroller: object): void {
  const chase = chases.get(scroller);
  if (!chase) return;
  if (chase.raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(chase.raf);
  chases.delete(scroller);
}

function land(scroller: BottomFollowScroller, height = scroller.scrollHeight): void {
  haltBottomChase(scroller);
  scroller.scrollTo({ top: height });
}

function glide(scroller: BottomFollowScroller & { scrollTop: number; clientHeight: number }, chase: Chase): void {
  const step = () => {
    const current = chases.get(scroller);
    if (!current) return;
    const height = scroller.scrollHeight;
    const max = height - scroller.clientHeight;
    // Check the previous write with this frame's read, before writing again.
    const top = scroller.scrollTop;
    if (top === current.before) {
      land(scroller, height);
      return;
    }
    if (Math.abs(top - current.pos) > 1) {
      chases.delete(scroller);
      return;
    }
    const remain = max - current.pos;
    const move = Math.min(remain, Math.max(devicePixel(), remain / CHASE_RATE));
    // Land instead of taking a last small step and then scrolling again.
    if (remain - move <= 0.5 || current.frames >= MAX_CHASE_FRAMES) {
      land(scroller, height);
      return;
    }
    current.before = top;
    current.pos += move;
    scroller.scrollTop = current.pos;
    current.frames += 1;
    current.raf = raf(step);
  };
  chase.raf = raf(step);
}

/** Follow content growth only while the reader remains pinned to the tail.
 * `smooth` glides to the last line. The default stays an instant jump. */
export function followBottomGrowth(scroller: BottomFollowScroller, following: boolean, smooth = false): boolean {
  if (!following) {
    haltBottomChase(scroller);
    return false;
  }
  if (!smooth) {
    land(scroller);
    return true;
  }
  const existing = chases.get(scroller);
  if (existing) {
    const top = scroller.scrollTop;
    if (top !== existing.before && Math.abs((top ?? 0) - existing.pos) > 1) {
      haltBottomChase(scroller);
      return true;
    }
    // Growth during a reply keeps the same glide. A fresh gap is what snaps.
    existing.frames = 0;
    return true;
  }
  if (typeof scroller.scrollTop !== "number" || typeof scroller.clientHeight !== "number") {
    haltBottomChase(scroller);
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
    return true;
  }
  const laidOut = scroller as BottomFollowScroller & { scrollTop: number; clientHeight: number };
  const height = laidOut.scrollHeight;
  const gap = height - laidOut.clientHeight - laidOut.scrollTop;
  if (gap > laidOut.clientHeight * SNAP_SHARE) {
    land(laidOut, height);
    return true;
  }
  if (gap <= 0.5) return true;
  const chase: Chase = { pos: laidOut.scrollTop, frames: 0, raf: 0 };
  chases.set(scroller, chase);
  glide(laidOut, chase);
  return true;
}

/** Frames after the pane is resized during which its content may still move the end. */
const RESIZE_FRAMES = 10;

function atEnd(scroller: HTMLElement): boolean {
  return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < BOTTOM_FOLLOW_THRESHOLD;
}

/**
 * Keep a pinned transcript at its true bottom when descendants mount or
 * resize after the parent's one-shot message scroll (for example TurnPresence),
 * and when the pane itself changes height: a banner above it (offline, an
 * error, a routine that failed, the turn timing line, the voice dock) or a
 * shorter window used to leave the bottom of the turn, the working line
 * included, below the fold until the next row arrived (2026-10-29). A reader
 * who scrolled up keeps the rows they read where they are on screen. One who
 * does not follow but rests at the end keeps the end when the pane itself is
 * resized (a file opens beside the chat and the rows wrap taller), never when
 * rows or text arrive (#10559).
 */
export function useBottomFollowResize(
  scrollRef: RefObject<HTMLElement | null>,
  transcriptRef: RefObject<HTMLElement | null>,
  followingRef: RefObject<boolean>,
  observeKey: string | null,
  smoothRef?: RefObject<boolean>,
  /** True while a search jump lands: an end it reaches is not a place the reader chose. */
  landingRef?: RefObject<boolean>,
  /** Where this hook moved a reader who does not follow, until the scroll event it causes. */
  keptEndRef?: RefObject<number | null>,
): void {
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const transcript = transcriptRef.current;
    if (!scroller || !transcript || observeKey === null) return;

    let paneTop = scroller.getBoundingClientRect().top;
    // Whether the reader rests at the end, as last settled: read once the pane
    // has its new size, the rows have already wrapped taller and it is too late.
    const read = () => ({ width: scroller.clientWidth, height: scroller.clientHeight, top: scroller.scrollTop, atEnd: atEnd(scroller) });
    let settled = read();
    const paneChanged = () => scroller.clientWidth !== settled.width || scroller.clientHeight !== settled.height;
    const settle = () => {
      // The glide measures its target on the next frame. Its own scroll and
      // resize events need only record that the reader is still in transit.
      if (followingRef.current && chases.has(scroller)) {
        settled = { width: scroller.clientWidth, height: scroller.clientHeight, top: scroller.scrollTop, atEnd: false };
        return;
      }
      settled = read();
    };
    // A resize reaches the rows and the message box over a few frames, each one
    // moving the end again: until it is over, only a move up is the reader's.
    // Counted in frames, not in time: a busy machine draws them seconds apart.
    let framesLeft = 0;
    let frame = 0;
    const countDown = () => {
      framesLeft -= 1;
      frame = framesLeft > 0 ? raf(countDown) : 0;
    };
    const resizing = () => paneChanged() || framesLeft > 0;
    const leftEnd = () => {
      if (landingRef?.current || (scroller.scrollTop < settled.top && !atEnd(scroller))) settled.atEnd = false;
    };
    const onScroll = () => {
      if (resizing()) leftEnd();
      else settle();
    };
    const observer = new ResizeObserver(() => {
      // the pane moved on screen by `shift` (a banner shown or gone above
      // it): a reader who is not following is scrolled by as much
      const top = scroller.getBoundingClientRect().top;
      const shift = top - paneTop;
      paneTop = top;
      if (!followBottomGrowth(scroller, followingRef.current, Boolean(smoothRef?.current))) {
        leftEnd();
        if (settled.atEnd && resizing()) {
          const before = scroller.scrollTop;
          scroller.scrollTo({ top: scroller.scrollHeight });
          if (keptEndRef && scroller.scrollTop !== before) keptEndRef.current = scroller.scrollTop;
        } else if (shift) moveReadingPlace(scroller, scroller.scrollTop + shift);
      }
      if (paneChanged()) {
        framesLeft = RESIZE_FRAMES;
        frame ||= raf(countDown);
      }
      settle();
    });
    // Dock padding is part of the scroll height but outside the content box.
    observer.observe(transcript, { box: "border-box" });
    // the pane's own box: its height changes when something around it shows
    observer.observe(scroller);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      haltBottomChase(scroller);
    };
  }, [followingRef, keptEndRef, landingRef, observeKey, scrollRef, smoothRef, transcriptRef]);
}
