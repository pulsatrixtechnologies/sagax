// A page's own desktop window, around the page (M-20261207-027): the system's
// window buttons and the drag handle, the way the main window has them.
// electron/artifact-window.mjs creates the window with the main window's own
// chrome (electron/window-chrome.mjs): on macOS the traffic lights at the top
// left, on Windows no native title bar (this page draws the caption buttons,
// WindowCaptionButtons, as the main window's page does), on Linux the native
// frame. The window's preload gives this page the platform and the caption
// controls (electron/artifact-window-preload.cjs), so the capabilities say the
// same chrome as in the main window and the same pieces apply:
//   - PageWindowFrame wraps everything the window draws (main.tsx), from the
//     first frame: a drag strip across the top first (WindowDragStrip), so
//     the window moves while the app loads, on the sign-in screen, on an
//     error, before the page shows; the caption buttons last, so their
//     no-drag cuts into every drag region above them (Blink resolves
//     -webkit-app-region in DOM order).
//   - the page's header (PageSurface) keeps clear of the system's buttons
//     (usePageWindowInset) and is the drag handle once the page shows
//     (its strip, #6379), every control in it cut out.
//   - the header hides until the pointer is over the window (#2336,
//     useHoverChrome); the system's buttons and the drag strip stay.
import { useEffect, useState, type ReactNode } from "react";

import { useCaptionChrome, useDesktopCapabilities, WindowDragStrip } from "../DesktopCapabilities";
import { WindowCaptionButtons } from "../WindowCaptionButtons";
import { pageIdOfWindow } from "@/lib/page-windows";

/** Whether this document is a page's own window (`/artifact-window` with a
 * `page:<id>` artifact; chats and artifacts have their own chrome). Pure. */
export function isPageWindowLocation(where: Pick<Location, "pathname" | "hash">): boolean {
  if (where.pathname !== "/artifact-window") return false;
  const artifactId = new URLSearchParams(where.hash.replace(/^#/, "")).get("artifact") ?? "";
  return pageIdOfWindow(artifactId) !== null;
}

/** Everything a page's own window draws, with the window's drag strip first
 * and, on Windows, its caption buttons last. Paints nothing else; in a
 * browser tab or on Linux (native chrome) it is only its children. */
export function PageWindowFrame({ children }: { children?: ReactNode }) {
  const { windowsCaption } = useCaptionChrome();
  return (
    <>
      <WindowDragStrip />
      {children}
      <WindowCaptionButtons visible={windowsCaption && Boolean(window.ogb?.windowControls)} />
    </>
  );
}

/** The room a page window's header keeps for the system's window buttons:
 * left of the macOS traffic lights (16px in, three lights), right of the
 * Windows caption buttons (three 44px buttons, WindowCaptionButtons, and a
 * gap). Nothing where the chrome is native. */
export function usePageWindowInset(): string | undefined {
  const { capabilities } = useDesktopCapabilities();
  if (capabilities.windowChrome === "mac-inset") return "ps-20";
  if (capabilities.windowChrome === "win-caption") return "pe-[140px]";
  return undefined;
}

const menuIsOpen = () => typeof document !== "undefined" && document.querySelector("[role=menu]") !== null;

/** A page in a window of its own shows only its content until the pointer is
 * over the window or the keyboard focus is inside it (#2336). `pinned` keeps
 * the chrome while a menu, the share popover or a side panel is open. */
export function useHoverChrome(enabled: boolean, pinned: boolean, onPointer?: (cb: (inside: boolean) => void) => () => void) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  // The desktop window's content is a frame that swallows pointer events, so
  // main tells whether the cursor is over the window (preload onPointer).
  useEffect(() => {
    if (!enabled || !onPointer) return;
    return onPointer((inside) => setHover(inside || menuIsOpen()));
  }, [enabled, onPointer]);
  const shown = !enabled || hover || focus || pinned;
  return {
    shown,
    rootProps: enabled ? {
      onPointerEnter: () => setHover(true),
      // an open menu is drawn outside the page (a popover): its pointer and
      // focus are the header's too, so the header stays while it is open
      onPointerLeave: () => setHover(menuIsOpen()),
      onFocus: () => setFocus(true),
      onBlur: (event: { currentTarget: Element; relatedTarget: EventTarget | null }) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setFocus(menuIsOpen());
      },
    } : {},
  };
}
