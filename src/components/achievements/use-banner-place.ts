// Where the earned banner sits while a window holds the screen (#10013). The
// banner is drawn over the windows (z-index 90 over the Settings' 50), so it
// must never sit on one. With no window it keeps the stylesheet's
// three-quarters place; with one it takes the backdrop above it; with no room
// there it waits, unseen, until there is. Windows are read from the page, so
// one that opens, closes or changes size while the banner is up counts too.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Keep clear of recent pages and modal windows, never a docked panel or
 * a floating one (those say aria-modal="false"). */
const WINDOWS = '[aria-modal="true"], dialog[open], [data-home-pages]:not([hidden])';
/** Clear space kept above and under the banner in the backdrop, in pixels:
 * small enough that a phone's 72px of backdrop still holds the banner. */
const GAP = 4;

/** The top edge of the highest window on screen, or null with none. */
function highestWindowTop(): number | null {
  let top: number | null = null;
  for (const element of document.querySelectorAll<HTMLElement>(WINDOWS)) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    // On a phone the space above recent pages also holds the greeting
    // and the composer. Keep the banner above the whole stack.
    const greeting = element.hasAttribute("data-home-pages")
      ? document.querySelector("[data-greeting-home]")?.getBoundingClientRect()
      : undefined;
    const edge = greeting?.height ? Math.min(rect.top, greeting.top) : rect.top;
    if (top === null || edge < top) top = edge;
  }
  return top;
}

/**
 * Place the banner `shown` (null: none) held by `ref`. `waiting` is true while
 * no room is left for it; `waitingNow` says the same before React has drawn it
 * again, for effects that run in the same pass.
 */
export function useBannerPlace(ref: RefObject<HTMLElement | null>, shown: string | null): { waiting: boolean; waitingNow: RefObject<boolean> } {
  const [waiting, setWaiting] = useState(false);
  const waitingNow = useRef(false);

  useLayoutEffect(() => {
    const banner = ref.current;
    const hold = (next: boolean) => {
      waitingNow.current = next;
      setWaiting(next);
    };
    if (shown === null || !banner) return hold(false);

    let aboveQuestion = false;
    let normalCenter = 0;
    const moveTo = (top: string, avoidingQuestion = false) => {
      const instant = aboveQuestion || avoidingQuestion || banner.hasAttribute("data-waiting");
      aboveQuestion = avoidingQuestion;
      if (banner.style.top === top) return;
      // coming back from a wait it appears in place, never gliding over a window
      if (instant) banner.style.transition = "none";
      banner.style.top = top;
      if (instant) {
        void banner.offsetHeight;
        banner.style.transition = "";
      }
    };
    const place = () => {
      // The sidebar can be resized, collapsed to a rail or slid off screen.
      const sidebar = document.querySelector("[data-sidebar]")?.getBoundingClientRect();
      const left = sidebar?.width ? Math.max(0, sidebar.right) : 0;
      const space = window.innerWidth - left;
      const center = left ? `${left + space / 2}px` : "";
      if (banner.style.left !== center) banner.style.left = center;
      const limit = left ? `${Math.max(0, space - 2 * GAP)}px` : "";
      if (banner.style.maxWidth !== limit) banner.style.maxWidth = limit;
      if (space < 300 + 2 * GAP) return hold(true);

      // Measure the stylesheet position before moving. While displaced, keep
      // that centre so the next scroll does not compare against our own move.
      const box = banner.getBoundingClientRect();
      if (!banner.style.top) normalCenter = box.top + box.height / 2;
      const top = highestWindowTop();
      const centerY = top === null ? normalCenter : Math.round(top / 2);
      const half = box.height / 2;
      let questionTop = Infinity;
      for (const question of document.querySelectorAll('[data-ask-card="pending"]')) {
        const rect = question.getBoundingClientRect();
        if (!rect.width || !rect.height || rect.right <= box.left || rect.left >= box.right) continue;
        if (rect.bottom <= centerY - half || rect.top >= centerY + half) continue;
        questionTop = Math.min(questionTop, rect.top);
      }
      const ceiling = Math.min(top ?? Infinity, questionTop);
      if (ceiling < box.height + 2 * GAP) return hold(true);
      if (questionTop < Infinity) {
        // A scrolling card is an obstacle, not an anchor.
        const previous = parseFloat(banner.style.top);
        if (!aboveQuestion || previous + half + GAP > ceiling) {
          moveTo(`${Math.round(ceiling / 2)}px`, true);
        }
      } else {
        moveTo(top === null ? "" : `${centerY}px`);
      }
      hold(false);
    };

    const resize = () => {
      banner.removeAttribute("data-placed");
      banner.style.top = "";
      // back at its own place: the question above is avoided anew
      aboveQuestion = false;
      place();
      void banner.offsetHeight;
      banner.setAttribute("data-placed", "");
    };
    resize();

    // Several commits can change the page before a paint. Read its final
    // geometry once, keeping initial placement and window resize synchronous.
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open", "aria-modal", "data-ask-card"] });
    window.addEventListener("resize", resize);
    document.addEventListener("scroll", place, true);
    // a window still scaling or sliding in is measured again once it has landed
    document.addEventListener("animationend", place, true);
    document.addEventListener("transitionend", place, true);
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      document.removeEventListener("scroll", place, true);
      document.removeEventListener("animationend", place, true);
      document.removeEventListener("transitionend", place, true);
      banner.removeAttribute("data-placed");
    };
  }, [ref, shown]);

  return { waiting, waitingNow };
}
