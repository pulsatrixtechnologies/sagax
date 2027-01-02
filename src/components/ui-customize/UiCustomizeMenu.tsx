// The app's one Customize entry point (M-20261129-029, #5729): a right click
// (mouse or trackpad) or a long press (the app's one beat, ../../lib/long-press,
// iPad and iPhone) on an interface element opens this menu, and Customize
// enters the mode with the element that was clicked held highlighted. It
// replaces the row the account menu used to carry, and the message bar's own
// little menu, with this one.
// The rows, the surface and the placement are the menu family's (../menu-look),
// so the menu looks and behaves like every other menu of the app.
// Where the native right-click menu is what the person needs (a text field, a
// link, an image, text they selected), this one stays out of the way: it never
// replaces Copy or Paste. And a row with its own menu keeps it alone: the two
// never show at once.
import { createPortal } from "react-dom";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { focusFirstMenuItem, moveMenuFocus } from "@/lib/menu-keys";
import { LONG_PRESS_MS, LONG_PRESS_SLOP_PX } from "@/lib/long-press";
import { ZONE_IDS, type ZoneId } from "@/lib/ui-layout/types";
import { MENU_FIT_ROW, MENU_ROW, MENU_SURFACE, MenuDivider, useMenuInWindow } from "../menu-look";
import { pointAt } from "./movable-elements";
import { useUiCustomize, type UiSelection } from "./UiCustomizeMode";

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

/** A row whose own right-click menu also answers a finger held down. */
const LONG_PRESS_MENU = "[data-long-press-menu]";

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
  if (node?.closest('[data-ui-zone="teamMenu"][data-ui-movable]')) return false;
  return node?.closest(OWN_MENU_HOST) != null;
}

/** True when the point lands on text the person selected: the browser's own
 * menu, with Copy, is the one they want there, never Customize. A range that
 * holds no text (a caret) does not count. */
function onSelectedText(node: Element | null): boolean {
  if (!node || typeof window === "undefined" || typeof window.getSelection !== "function") return false;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  if (!selection.toString().trim()) return false;
  for (let index = 0; index < selection.rangeCount; index += 1) {
    if (selection.getRangeAt(index).intersectsNode(node)) return true;
  }
  return false;
}

/** A press that can end in a context menu: the secondary button, a Control
 * click on macOS, or a finger. */
function mayOpenMenu(event: PointerEvent): boolean {
  return event.button === 2 || event.ctrlKey || event.pointerType === "touch";
}

type CustomizeMenu = { left: number; top: number; target: UiSelection; dialog?: HTMLDialogElement | null;
  /** The element to give the focus back to: set when a key opened the menu. */
  opener?: HTMLElement };

export function UiCustomizeContextMenu() {
  const [menu, setMenu] = useState<CustomizeMenu | null>(null);
  // Until when the mouse events a browser makes up once a finger lifts
  // (mousedown, mouseup, click) belong to the long press that opened this
  // menu: they neither close it nor press what lies under it, as the link
  // card's long press does (../LinkHoverCard).
  const liftUntil = useRef(0);
  useEffect(() => {
    if (typeof document === "undefined") return;
    let timer = 0;
    let press: { left: number; top: number } | null = null;
    let lastLongPress = { at: 0, left: 0, top: 0 };
    // Whether the press that is about to open a menu landed on selected text,
    // read when it went down: a right click on macOS selects the word under it
    // before the contextmenu event, and that word is not a selection the
    // person made. Null when no press is pending (a keyboard menu key).
    let pressOnSelection: boolean | null = null;
    // The contextmenu event in flight and what its press said about the
    // selection; the event this menu answered, so the check after the
    // dispatch never closes it.
    let current: { event: Event; onSelection: boolean; keyboard: boolean } | null = null;
    let answered: Event | null = null;
    // A finger is down, and the menu opened during its press: its lift is
    // not a click.
    let fingerDown = false;
    let pressOpened = false;
    // The platform answers a long touch with its own contextmenu (Android,
    // Windows; iOS never does). Once it has, a long press waits for that event
    // instead of this menu's own beat, so a row with its own menu never shows
    // this one first, even for a blink.
    let touchFiresMenu = false;

    const openAt = (left: number, top: number, node: Element | null, opener?: HTMLElement): boolean => {
      const target = targetFor(node);
      if (!target) return false;
      pointAt(node?.closest<HTMLElement>("[data-ui-movable][data-ui-zone]") ?? null);
      // The keyboard event points into the command. Keep its text readable
      // beneath the open disclosure by starting the popup below the row.
      if (opener?.closest("details[open]")) top = opener.getBoundingClientRect().bottom + 4;
      setMenu({ left, top, target, dialog: node?.closest("dialog"), opener });
      return true;
    };

    const cancelPress = () => {
      if (timer) window.clearTimeout(timer);
      timer = 0;
      press = null;
    };

    // Before any element sees it. The platform's own contextmenu ends the
    // long press: from here this event is the one answer to the gesture. Once
    // every handler has had its turn, an element that answered it with its
    // own menu (a conversation row, a pinned tile) closes this one, so the
    // same press never shows two menus (Android and Windows fire contextmenu
    // on a long touch, iOS never does).
    const onContextMenuCapture = (event: MouseEvent) => {
      if (timer !== 0 || pressOpened || (event as PointerEvent).pointerType === "touch") touchFiresMenu = true;
      cancelPress();
      const node = event.target instanceof Element ? event.target : null;
      // The menu key and Shift+F10 come with no press before them.
      const keyboard = pressOnSelection === null && event.button !== 2;
      current = { event, onSelection: pressOnSelection ?? onSelectedText(node), keyboard };
      pressOnSelection = null;
      window.setTimeout(() => {
        if (event.defaultPrevented && answered !== event) setMenu(null);
      }, 0);
    };

    const onContextMenu = (event: MouseEvent) => {
      // A surface that answered the click (its own menu, or a drag) is not ours.
      if (event.defaultPrevented) return;
      const node = event.target instanceof Element ? event.target : null;
      if (keepsOwnMenu(node)) return;
      const onSelection = current?.event === event ? current.onSelection : onSelectedText(node);
      const opener = current?.event === event && current.keyboard && node instanceof HTMLElement ? node : undefined;
      current = null;
      if (onSelection) return;
      // A long press already opened it: the platform's own contextmenu is the
      // same gesture, not a second one, and the browser's menu stays shut.
      if (
        Date.now() - lastLongPress.at < SAME_GESTURE_MS
        && Math.abs(event.clientX - lastLongPress.left) < LONG_PRESS_SLOP_PX
        && Math.abs(event.clientY - lastLongPress.top) < LONG_PRESS_SLOP_PX
      ) {
        answered = event;
        event.preventDefault();
        return;
      }
      if (!openAt(event.clientX, event.clientY, node, opener)) return;
      answered = event;
      event.preventDefault();
      if (fingerDown) pressOpened = true;
    };

    const onPointerDown = (event: PointerEvent) => {
      // A new press is a new gesture: whatever follows it is the person's.
      liftUntil.current = 0;
      pressOpened = false;
      const node = event.target instanceof Element ? event.target : null;
      pressOnSelection = mayOpenMenu(event) ? onSelectedText(node) : null;
      if (event.pointerType !== "touch") return;
      fingerDown = true;
      if (touchFiresMenu || keepsOwnMenu(node) || pressOnSelection || !(targetFor(node) || node?.closest(LONG_PRESS_MENU))) return;
      cancelPress();
      press = { left: event.clientX, top: event.clientY };
      const at = press;
      timer = window.setTimeout(() => {
        timer = 0;
        press = null;
        lastLongPress = { at: Date.now(), left: at.left, top: at.top };
        // The element under the finger may have moved in the meantime; a
        // surface that cannot say what is under a point keeps the pressed one.
        const under = typeof document.elementFromPoint === "function"
          ? document.elementFromPoint(at.left, at.top)
          : null;
        // A row whose own menu answers a long press gets the event the
        // platform would have sent: iOS never sends one (#11369).
        const own = (under ?? node)?.closest(LONG_PRESS_MENU);
        if (own) {
          pressOpened = !own.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: at.left, clientY: at.top }));
          return;
        }
        pressOpened = openAt(at.left, at.top, under ?? node);
      }, LONG_PRESS_MS);
    };

    // A tap need not fire contextmenu. A key starts a separate gesture.
    const onKeyDown = () => { pressOnSelection = null; };

    const onPointerEnd = () => {
      cancelPress();
      if (pressOpened) liftUntil.current = Date.now() + SAME_GESTURE_MS;
      pressOpened = false;
      fingerDown = false;
    };

    // The lift of the press that opened the menu, turned into mouse events by
    // the browser: swallowed before anything sees them, the click last.
    const onLiftMouse = (event: MouseEvent) => {
      if (Date.now() > liftUntil.current) return;
      event.preventDefault();
      // Immediate: an open menu's own press-elsewhere listener sits on the
      // window too, and would close the menu this press just opened.
      event.stopImmediatePropagation();
      if (event.type === "click") liftUntil.current = 0;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!timer || !press) return;
      if (
        Math.abs(event.clientX - press.left) > LONG_PRESS_SLOP_PX
        || Math.abs(event.clientY - press.top) > LONG_PRESS_SLOP_PX
      ) cancelPress();
    };

    document.addEventListener("contextmenu", onContextMenuCapture, true);
    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerEnd, true);
    document.addEventListener("pointercancel", onPointerEnd, true);
    for (const type of ["mousedown", "mouseup", "click"] as const) window.addEventListener(type, onLiftMouse, true);
    // A scroll, a zoom or the window losing the press ends the long press.
    document.addEventListener("scroll", cancelPress, true);
    window.addEventListener("blur", cancelPress);
    return () => {
      cancelPress();
      document.removeEventListener("contextmenu", onContextMenuCapture, true);
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerEnd, true);
      document.removeEventListener("pointercancel", onPointerEnd, true);
      for (const type of ["mousedown", "mouseup", "click"] as const) window.removeEventListener(type, onLiftMouse, true);
      document.removeEventListener("scroll", cancelPress, true);
      window.removeEventListener("blur", cancelPress);
    };
  }, []);

  return useCustomizeMenu(menu, () => setMenu(null), { liftUntil, opener: menu?.opener });
}

/** A zone can supply its own actions above the same Customize command. */
export function useCustomizeMenu(
  menu: CustomizeMenu | null,
  dismiss: () => void,
  { liftUntil, actions, label, opener, tabReturns = false }: {
    liftUntil?: RefObject<number>;
    actions?: ReactNode;
    label?: string;
    opener?: HTMLElement;
    /** Tab and Shift+Tab close the menu and the opener keeps the focus, as in the column's other menus. */
    tabReturns?: boolean;
  },
) {
  const ui = useUiCustomize();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closeMenu = useRef(dismiss);
  closeMenu.current = dismiss;
  const labelId = useId();
  // Same placement as every other context menu: stay in the window, flip up
  // near the bottom (D-20261127-005).
  // The hook measures after every render, including when page actions load.
  useMenuInWindow(menuRef, menu);

  // Once per opening, told by its place: a caller may build `menu` anew on every
  // render, and a render must not take the focus back from the person's row (#11471).
  const openedAt = menu ? `${menu.left},${menu.top}` : null;
  useLayoutEffect(() => {
    if (openedAt && opener) focusFirstMenuItem(menuRef.current);
  }, [openedAt, opener]);

  // UiMovable replaces its children when the mode changes. Keep the stable
  // disclosure button, or find the new control by the original row identity.
  const origin = useRef<{ control: HTMLElement; target: UiSelection } | null>(null);
  useLayoutEffect(() => {
    if (!origin.current) return;
    if (ui.active) {
      document.querySelector<HTMLElement>("[data-ui-customize-save]")?.focus();
      return;
    }
    const { control, target } = origin.current;
    origin.current = null;
    control.focus();
    if (document.activeElement !== document.body) return;
    const row = [...document.querySelectorAll<HTMLElement>("[data-ui-movable]")].find(node =>
      node.dataset.uiZone === target.zoneId && node.dataset.uiMovable === target.id);
    const focusable = "button:enabled, a[href], input:enabled, select:enabled, summary, [tabindex='0']";
    (row?.querySelector<HTMLElement>(focusable) ?? document.querySelector<HTMLElement>(focusable))?.focus();
  }, [ui.active]);

  const onlyCustomize = !actions;
  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      // The finger that opened it lifting is not a press elsewhere.
      if (Date.now() <= (liftUntil?.current ?? 0)) return;
      if (menuRef.current?.contains(event.target as Node)) return;
      closeMenu.current();
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      // Tab leaves a menu of one row: it closes, and Tab goes on from the opener.
      const leaves = event.key === "Tab" && opener && (onlyCustomize || tabReturns);
      if (event.key !== "Escape" && !leaves) return;
      if (!leaves || tabReturns) event.preventDefault();
      event.stopPropagation();
      opener?.focus();
      if (opener && document.activeElement !== opener) {
        // Its own menu (<details>) closed when the focus left it: open it again.
        opener.closest("details")?.setAttribute("open", "");
        opener.focus();
      }
      closeMenu.current();
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menu, opener, liftUntil, onlyCustomize, tabReturns]);

  if (!menu) return null;
  if (typeof document === "undefined" || !document.body) return null;
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      onKeyDown={actions ? (event) => {
        if (event.target instanceof HTMLInputElement) return;
        if (moveMenuFocus(event.currentTarget, event.key, document.activeElement)) {
          event.preventDefault();
          event.stopPropagation();
        }
      } : undefined}
      id={labelId}
      aria-label={label ?? t("ui.customize.menu.aria")}
      data-ui-customize-menu=""
      // Not a press outside the panel it was opened in (the Inbox): that one stays open.
      onPointerDown={(event) => event.stopPropagation()}
      data-ui-customize-menu-zone={menu.target.zoneId}
      data-ui-customize-menu-id={menu.target.id ?? undefined}
      style={{ left: menu.left, top: menu.top }}
      className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-50")}
    >
      {actions}
      {actions && <MenuDivider />}
      <button
        type="button"
        role="menuitem"
        className={MENU_ROW}
        data-ui-customize-menu-action=""
        onClick={() => {
          const target = menu.target;
          closeMenu.current();
          // Already in the mode: the person's draft stays, the highlight moves.
          if (ui.active) ui.select(target);
          else {
            if (opener) origin.current = { control: opener.closest("details")?.querySelector("summary") ?? opener, target };
            ui.begin(target);
          }
        }}
      >
        {t("ui.customize.menu.action")}
      </button>
    </div>,
    // Keep the keyboard popup inside its disclosure so focus stays within
    // the parent menu until the person leaves both.
    opener?.closest("details[open]") ?? menu.dialog ?? opener?.closest("dialog") ?? document.body,
  );
}
