// Keeps a popover drawn in a portal (fixed, on document.body) next to its
// anchor: placed before the first paint, then again whenever anything
// scrolls, the window changes size or the popover itself does (a search in
// the reaction picker). The placement rules live in src/lib/popover-placement.ts.
// While its anchor is scrolled out of the container that shows it (a
// message out of the transcript's view), the popover is hidden rather than
// left floating over the header or the composer.
import { useLayoutEffect, type RefObject } from "react";

import { composerFloor, composerDock } from "@/lib/composer-floor";
import { pageZoom, placeBeside, placePopover } from "@/lib/popover-placement";
import { scrollParent } from "@/lib/scroll-parent";

export function useAnchoredPopover(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  popupRef: RefObject<HTMLElement | null>,
  { prefer, align, gap, beside }: { prefer: "above" | "below"; align: "start" | "end"; gap?: number; /** at the anchor's side while the window has the room */ beside?: boolean },
) {
  useLayoutEffect(() => {
    if (!open) return;
    const anchorAtOpen = anchorRef.current;
    const scroller = anchorAtOpen ? scrollParent(anchorAtOpen) : null;
    const transcript = anchorAtOpen?.closest("[data-transcript-viewport]");
    const place = () => {
      const anchor = anchorRef.current;
      const popup = popupRef.current;
      if (!anchor || !popup) return;
      const box = anchor.getBoundingClientRect();
      const shown = scroller?.getBoundingClientRect();
      const away = Boolean(shown && (box.bottom <= shown.top || box.top >= shown.bottom));
      popup.style.visibility = away ? "hidden" : "";
      // offset sizes, not the box: the opening pop scales the popover; the
      // full height, even while a max height makes it scroll inside
      const height = popup.scrollHeight + (popup.offsetHeight - popup.clientHeight);
      const zoom = pageZoom(popup);
      const size = { width: popup.offsetWidth * zoom, height: height * zoom };
      const rtl = getComputedStyle(anchor).direction === "rtl";
      const edge = (align === "end") !== rtl ? "right" : "left";
      const viewport = window.visualViewport?.height ?? window.innerHeight;
      const floor = transcript && composerFloor(anchor);
      const view = { width: window.innerWidth, height: Math.min(viewport, floor ?? viewport) };
      const side = beside ? placeBeside(box, size, view, { rtl }) : null;
      if (side) {
        Object.assign(popup.style, { left: `${side.left / zoom}px`, top: `${side.top / zoom}px`, maxHeight: "" });
        popup.dataset.side = "beside";
        return;
      }
      const spot = placePopover(box, size, view, { prefer, edge, gap });
      popup.style.left = `${spot.left / zoom}px`;
      popup.style.top = `${spot.top / zoom}px`;
      const maxHeight = spot.maxHeight === undefined ? "" : `${spot.maxHeight / zoom}px`;
      if (popup.style.maxHeight !== maxHeight) popup.style.maxHeight = maxHeight;
      popup.dataset.side = spot.side;
    };
    // a scroll inside the popover (the picker's grid) moves nothing
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && popupRef.current?.contains(event.target)) return;
      place();
    };
    place();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (popupRef.current) observer?.observe(popupRef.current);
    if (anchorRef.current) observer?.observe(anchorRef.current);
    const dock = transcript && anchorAtOpen && composerDock(anchorAtOpen);
    if (dock) observer?.observe(dock);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      observer?.disconnect();
    };
  }, [open, anchorRef, popupRef, prefer, align, gap, beside]);
}
