// The app's one Customize entry point (M-20261129-029, #5729): a right click
// (mouse or trackpad) or a long press (about 450 ms, iPad and iPhone) on an
// interface element opens this menu, and Customize enters the mode with the
// element that was clicked held highlighted. It replaces the row the account
// menu used to carry, and the message bar's own little menu, with this one.
// The rows, the surface and the placement are the menu family's (../menu-look),
// so the menu looks and behaves like every other menu of the app.
// Where the native right-click menu is what the person needs (a text field, a
// link, an image), this one stays out of the way: it never replaces Copy or Paste.
import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { ZONE_IDS, type ZoneId } from "@/lib/ui-layout/types";
import { MENU_FIT_ROW, MENU_ROW, MENU_SURFACE, useMenuInWindow } from "../menu-look";
import { useUiCustomize, type UiSelection } from "./UiCustomizeMode";

/** How long a finger stays down before the menu opens: the platform's own beat,
 * and short enough to answer before the person lifts. A scroll cancels it. */
const LONG_PRESS_MS = 450;
/** A press that travels further than this is a scroll or a drag, not a press. */
const PRESS_SLOP_PX = 10;
/** A touch device that fires its own contextmenu right after a long press is
 * answered once, never twice. */
const SAME_GESTURE_MS = 800;

/** Surfaces that keep their own right-click menu (the browser's copy, paste and
 * "Open link", or a menu of the app that answers the click itself). */
const OWN_MENU_HOST = [
  "input",
  "textarea",
  "select",
  "[contenteditable]",
  "[role='textbox']",
  "a[href]",
  "img",
  "video",
  "audio",
  "canvas",
  "[role='menu']",
  "[role='menuitem']",
  "[role='listbox']",
  "[role='option']",
].join(",");

/** The element the point landed on, else the customizable zone around it, else
 * null: a surface with no id and no zone answers nothing, so the native menu
 * keeps it. */
function targetFor(node: Element | null): UiSelection | null {
  if (!node) return null;
  const movable = node.closest<HTMLElement>("[data-ui-movable][data-ui-zone]");
  const zone = node.closest<HTMLElement>("[data-ui-customize-zone]");
  const zoneId = (movable?.getAttribute("data-ui-zone")
    ?? zone?.getAttribute("data-ui-customize-zone") ?? "") as ZoneId;
  if (!ZONE_IDS.includes(zoneId)) return null;
  return { zoneId, id: movable?.getAttribute("data-ui-movable") ?? null };
}

/** True where the person already has a right-click menu worth keeping: the
 * browser's copy and paste in a field, a link's own menu, or a menu of the app
 * that answers the click itself. "Customize" never replaces those. */
function keepsOwnMenu(node: Element | null): boolean {
  return node?.closest(OWN_MENU_HOST) != null;
}

export function UiCustomizeContextMenu() {
  const ui = useUiCustomize();
  const [menu, setMenu] = useState<{ left: number; top: number; target: UiSelection } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const labelId = useId();
  // Same placement as every other context menu: stay in the window, flip up
  // near the bottom (D-20261127-005).
  useMenuInWindow(menuRef, menu);

  useEffect(() => {
    if (typeof document === "undefined") return;
    let timer = 0;
    let press: { left: number; top: number } | null = null;
    let lastLongPress = { at: 0, left: 0, top: 0 };

    const openAt = (left: number, top: number, node: Element | null): boolean => {
      const target = targetFor(node);
      if (!target) return false;
      setMenu({ left, top, target });
      return true;
    };

    const onContextMenu = (event: MouseEvent) => {
      // A surface that answered the click (its own menu, or a drag) is not ours.
      if (event.defaultPrevented) return;
      const node = event.target instanceof Element ? event.target : null;
      if (keepsOwnMenu(node)) return;
      // A long press already opened it: the platform's own contextmenu is the
      // same gesture, not a second one.
      if (
        Date.now() - lastLongPress.at < SAME_GESTURE_MS
        && Math.abs(event.clientX - lastLongPress.left) < PRESS_SLOP_PX
        && Math.abs(event.clientY - lastLongPress.top) < PRESS_SLOP_PX
      ) return;
      if (!openAt(event.clientX, event.clientY, node)) return;
      event.preventDefault();
    };

    const cancelPress = () => {
      if (timer) window.clearTimeout(timer);
      timer = 0;
      press = null;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      const node = event.target instanceof Element ? event.target : null;
      if (keepsOwnMenu(node) || !targetFor(node)) return;
      press = { left: event.clientX, top: event.clientY };
      const at = press;
      timer = window.setTimeout(() => {
        timer = 0;
        press = null;
        if (!at) return;
        lastLongPress = { at: Date.now(), left: at.left, top: at.top };
        // The element under the finger may have moved in the meantime; a
        // surface that cannot say what is under a point keeps the pressed one.
        const under = typeof document.elementFromPoint === "function"
          ? document.elementFromPoint(at.left, at.top)
          : null;
        openAt(at.left, at.top, under ?? node);
      }, LONG_PRESS_MS);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!timer || !press) return;
      if (
        Math.abs(event.clientX - press.left) > PRESS_SLOP_PX
        || Math.abs(event.clientY - press.top) > PRESS_SLOP_PX
      ) cancelPress();
    };

    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", cancelPress, true);
    document.addEventListener("pointercancel", cancelPress, true);
    // A scroll, a zoom or the window losing the press ends the long press.
    document.addEventListener("scroll", cancelPress, true);
    window.addEventListener("blur", cancelPress);
    return () => {
      cancelPress();
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", cancelPress, true);
      document.removeEventListener("pointercancel", cancelPress, true);
      document.removeEventListener("scroll", cancelPress, true);
      window.removeEventListener("blur", cancelPress);
    };
  }, []);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setMenu(null);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menu]);

  if (!menu) return null;
  if (typeof document === "undefined" || !document.body) return null;
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      id={labelId}
      aria-label={t("ui.customize.menu.aria")}
      data-ui-customize-menu=""
      data-ui-customize-menu-zone={menu.target.zoneId}
      data-ui-customize-menu-id={menu.target.id ?? undefined}
      style={{ left: menu.left, top: menu.top }}
      className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-50")}
    >
      <button
        type="button"
        role="menuitem"
        className={MENU_ROW}
        data-ui-customize-menu-action=""
        onClick={() => {
          const target = menu.target;
          setMenu(null);
          // Already in the mode: the person's draft stays, the highlight moves.
          if (ui.active) ui.select(target);
          else ui.begin(target);
        }}
      >
        {t("ui.customize.menu.action")}
      </button>
    </div>,
    document.body,
  );
}
