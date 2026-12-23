// Where the earned banner sits while a window holds the screen (#10013). The
// banner is drawn over the windows (z-index 90 over the Settings' 50), so it
// must never sit on one. With no window it keeps the stylesheet's
// three-quarters place; with one it takes the backdrop above it; with no room
// there it waits, unseen, until there is. Windows are read from the page, so
// one that opens, closes or changes size while the banner is up counts too.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** What holds the screen over the app: modal windows, never a docked panel or
 * a floating one (those say aria-modal="false"). */
const WINDOWS = '[aria-modal="true"], dialog[open]';
/** Clear space kept above and under the banner in the backdrop, in pixels:
 * small enough that a phone's 72px of backdrop still holds the banner. */
const GAP = 4;

/** The top edge of the highest window on screen, or null with none. */
function highestWindowTop(): number | null {
  let top: number | null = null;
  for (const element of document.querySelectorAll<HTMLElement>(WINDOWS)) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    if (top === null || rect.top < top) top = rect.top;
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
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open", "aria-modal"] });
    window.addEventListener("resize", place);
    // a window still scaling or sliding in is measured again once it has landed
    document.addEventListener("animationend", place, true);
    document.addEventListener("transitionend", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("animationend", place, true);
      document.removeEventListener("transitionend", place, true);
      banner.removeAttribute("data-placed");
    };
  }, [ref, shown]);

  return { waiting, waitingNow };
}
