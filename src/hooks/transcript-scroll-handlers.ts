// Gesture handlers for the transcript pane. They sit beside
// useTranscriptViewport so that hook stays a readable size.
import type { PointerEvent, TouchEvent, WheelEvent } from "react";
import { BOTTOM_FOLLOW_THRESHOLD, shouldResumeBottomFollow } from "@/lib/bottom-follow";
import { pulledToEnd, settleReadingPlace } from "@/lib/reading-place";

export const AUTO_EXPAND_TOP_THRESHOLD = 250;

/** Upward wheel, in pixels, that leaves the bottom while the pane is still
 * resting there. Smaller deltas are trackpad inertia and elastic bounce:
 * they used to drop follow, then the next line grew below the fold. */
const UPWARD_WHEEL_DETACH = 16;

/** True when the gesture started inside a scrollable box nested in the
 * transcript (code block, table, pre) that can still move up: the box eats the
 * gesture, the transcript itself does not move. */
function nestedCanScrollUp(target: EventTarget | null, root: HTMLElement | null): boolean {
  let node = target instanceof Element ? target : null;
  while (node && node !== root) {
    if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 1 && node.scrollTop > 0) {
      const overflowY = getComputedStyle(node).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") return true;
    }
    node = node.parentElement;
  }
  return false;
}

type ScrollRefs = {
  scrollRef: { current: HTMLDivElement | null };
  followRef: { current: boolean };
  previousScrollTop: { current: number };
  previousScrollHeight: { current: number };
  touchY: { current: number };
  landingRef: { current: boolean };
  keptEndRef: { current: number | null };
  setBottomFollow: (next: boolean) => void;
  canScrollUp: () => boolean;
  triggerAutoEarlier: () => void;
};

/** For the scrolling element, next to ref={scrollRef}. */
export function transcriptScrollHandlers({
  scrollRef,
  followRef,
  previousScrollTop,
  previousScrollHeight,
  touchY,
  landingRef,
  keptEndRef,
  setBottomFollow,
  canScrollUp,
  triggerAutoEarlier,
}: ScrollRefs) {
  const atEnd = () => {
    const el = scrollRef.current;
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_FOLLOW_THRESHOLD;
  };
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const scrollTop = el.scrollTop;
    const height = el.scrollHeight;
    const distanceFromBottom = height - scrollTop - el.clientHeight;
    // The content got shorter and the browser pulled the reader to its end.
    // The rows are measured later in this frame and give the place back: only
    // an end still there afterwards is one where the reader rests.
    if (!followRef.current && !landingRef.current && pulledToEnd(el, scrollTop, distanceFromBottom)) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        settleReadingPlace(el);
        if (scrollRef.current === el) onScroll();
      }));
      return;
    }
    settleReadingPlace(el, scrollTop);
    const prevScrollTop = previousScrollTop.current;
    // Rows replacing their estimate change the scroll height and the
    // browser then reports a different scrollTop. That is not the reader
    // leaving the bottom: follow stays, and the resize pin catches the end.
    const layoutShift = previousScrollHeight.current !== 0 && height !== previousScrollHeight.current;
    // A search jump opens the folded message it lands on, and the row is short
    // for one frame: the browser clamps the jump onto an end that is not the
    // real one. Arming follow there pulled the reader off the match (#10764).
    const clampedLanding = landingRef.current && height < previousScrollHeight.current;
    // The pane was resized and kept the end in view (#10559), or its glide
    // landed as the reader took over (#10866): not the reader's scroll, so one
    // who took the scrollbar there is not made to follow.
    const keptEnd = keptEndRef.current === scrollTop;
    keptEndRef.current = null;
    previousScrollHeight.current = height;
    const resume = shouldResumeBottomFollow({
      following: followRef.current,
      previousScrollTop: prevScrollTop,
      scrollTop,
      distanceFromBottom,
    });
    previousScrollTop.current = scrollTop;
    // At the rest position with follow off (stale state): arm it again. No
    // scroll is issued, so this never moves the viewport. A jump that
    // clamps down onto the real end (the last step moved up) is still the
    // end: the pill hides.
    const atRest = distanceFromBottom < BOTTOM_FOLLOW_THRESHOLD;
    // The pixels moved up, off the bottom. A wheel that never leaves the
    // rest position must not detach follow; this does, once they have.
    if (followRef.current && scrollTop + 1 < prevScrollTop && !atRest && !layoutShift) {
      setBottomFollow(false);
    } else if (!clampedLanding && !keptEnd && (resume || (!followRef.current && atRest))) {
      setBottomFollow(true);
    } else if (!followRef.current && scrollTop <= AUTO_EXPAND_TOP_THRESHOLD) {
      triggerAutoEarlier();
    }
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      // grabbing the scrollbar is a scroll gesture too: the lane lives
      // past the content box (clientWidth excludes it)
      const el = scrollRef.current;
      if (el && e.target === el && e.nativeEvent.offsetX >= el.clientWidth) setBottomFollow(false);
    },
    onWheel: (e: WheelEvent<HTMLDivElement>) => {
      landingRef.current = false;
      // A real upward move: not a mostly horizontal swipe, not momentum noise,
      // not a nested scroller (code block, table) that can still move up.
      if (e.deltaY < -1 && Math.abs(e.deltaY) >= Math.abs(e.deltaX) && !nestedCanScrollUp(e.target, scrollRef.current)) {
        // Still resting on the bottom: only a real upward move detaches.
        // A small delta there is bounce, and follow must stay so the next
        // line does not open above the fold.
        const el = scrollRef.current;
        if (!el) return;
        const top = el.scrollTop;
        const range = el.scrollHeight - el.clientHeight;
        if (top > 0 && range > BOTTOM_FOLLOW_THRESHOLD &&
          (range - top >= BOTTOM_FOLLOW_THRESHOLD || e.deltaY <= -UPWARD_WHEEL_DETACH)) setBottomFollow(false);
        // While following, only a real upward move asks for history: a
        // thread whose page never overflows keeps following, so the bounce
        // filter above never switched follow off, yet the reader who wants
        // to read back must still be able to. A thread that fits the pane
        // cannot detach follow on this gesture either (nothing moved).
        if (top <= AUTO_EXPAND_TOP_THRESHOLD && (!followRef.current || e.deltaY <= -UPWARD_WHEEL_DETACH)) {
          triggerAutoEarlier();
        }
      } else if (atEnd()) {
        setBottomFollow(true);
      }
    },
    onTouchStart: (e: TouchEvent<HTMLDivElement>) => {
      landingRef.current = false;
      touchY.current = e.touches[0]?.clientY ?? 0;
    },
    onTouchMove: (e: TouchEvent<HTMLDivElement>) => {
      const y = e.touches[0]?.clientY ?? 0;
      if (y > touchY.current + 4) {
        if (canScrollUp() && !nestedCanScrollUp(e.target, scrollRef.current)) setBottomFollow(false);
        const el = scrollRef.current;
        // As the wheel: while following, only a real upward swipe asks for
        // history (a tap or a resting finger is not one).
        if (el && el.scrollTop <= AUTO_EXPAND_TOP_THRESHOLD && (!followRef.current || touchY.current - y > UPWARD_WHEEL_DETACH)) {
          triggerAutoEarlier();
        }
      } else if (atEnd()) {
        setBottomFollow(true);
      }
    },
    onScroll,
  };
}
