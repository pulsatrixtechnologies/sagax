// Where the earned banner sits while a window holds the screen (#10013). The
// banner is drawn over the windows (z-index 90 over the Settings' 50), so it
// must never sit on one. With no window it keeps the stylesheet's
// three-quarters place; with one it takes the backdrop above it; with no room
// there it waits, unseen, until there is. Windows are read from the page, so
// one that opens, closes or changes size while the banner is up counts too.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Keep clear of questions, recent pages and modal windows, never a docked panel or
 * a floating one (those say aria-modal="false"). */
const WINDOWS = '[aria-modal="true"], dialog[open], [data-home-pages]:not([hidden]), [data-ask-card="pending"]';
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
    if (element.hasAttribute("data-ask-card") && (rect.bottom <= 0 || rect.top >= window.innerHeight)) continue;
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

    const moveTo = (top: string) => {
      if (banner.style.top === top) return;
      // coming back from a wait it appears in place, never gliding over a window
      const unseen = banner.hasAttribute("data-waiting");
      if (unseen) banner.style.transition = "none";
      banner.style.top = top;
      if (unseen) {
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
      const top = highestWindowTop();
      if (top === null) {
        moveTo("");
        return hold(false);
      }
      const crowded = top < banner.getBoundingClientRect().height + 2 * GAP;
      if (!crowded) moveTo(`${Math.round(top / 2)}px`);
      hold(crowded);
    };

    place();
    // from here on a change of place glides; the first one is not a move
    void banner.offsetHeight;
    banner.setAttribute("data-placed", "");

    const observer = new MutationObserver(place);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open", "aria-modal", "data-ask-card"] });
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    // a window still scaling or sliding in is measured again once it has landed
    document.addEventListener("animationend", place, true);
    document.addEventListener("transitionend", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
      document.removeEventListener("animationend", place, true);
      document.removeEventListener("transitionend", place, true);
      banner.removeAttribute("data-placed");
    };
  }, [ref, shown]);

  return { waiting, waitingNow };
}
