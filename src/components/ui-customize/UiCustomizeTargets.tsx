// The controls of the Customize mode (#11443). A discreet outline shows what
// can be set. Touching an element, or Enter on it, opens one small bar beside
// it: the grip, up, down, hide. The app under it never moves: the outline is
// not a box, and the bar floats.
// Mouse: a click selects, a drag moves the element itself or its grip. A
// second click on the same element selects the block around it.
// Touch: a tap selects, the grip drags, a swipe still scrolls.
// Keyboard: Tab goes from element to element, the arrows move the one that has
// the focus, Enter opens its bar, Delete hides it, Escape closes the bar.
import { ChevronDown, ChevronUp, Eye, EyeOff, GripVertical } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { EditStops } from "./edit-stops";
import { canHide, canMove, EDIT, elementAt, nodeOf, pointAt, pointedNode, rectOf, specOf, type MovableSpec } from "./movable-elements";
import { canStep, dropElement, dropTarget, neighbours, stepElement, stepPlace } from "./moves";
import { useUiCustomize } from "./UiCustomizeMode";

/** What belongs to the mode itself answers its own events. */
const OWN = "[data-ui-customize-bar], [data-ui-customize-toolbar], [data-ui-customize-hidden], [data-ui-customize-menu], [data-confirm-dialog], [role='alertdialog']";
/** The trays and the bar: a press there is not a press outside what is open. */
const FLOATS = "[data-ui-customize-chrome], [data-ui-customize-bar]";
/** In a field, these keys set its value. */
const FIELD_KEYS = new Set(["PageUp", "PageDown", "Home", "End"]);
const DRAG_PX = 5;
const EDGE_PX = 64;
const GAP = 8;

type Press = { node: HTMLElement | null; x: number; y: number; id: number; again: boolean; drags: boolean };
type Drop = { onto: MovableSpec } | { place: "above" | "below" };

function pathAt(x: number, y: number): MovableSpec[] {
  const target = document.elementFromPoint(x, y);
  const path: MovableSpec[] = [];
  for (let node = elementAt(target, x, y); node; node = node.parentElement?.closest<HTMLElement>(EDIT) ?? null) {
    const spec = specOf(node);
    if (spec) path.push(spec);
  }
  return path;
}

/** The part of the element its scrolling panes leave in view, or null. */
function seen(rect: DOMRect | null, panes: readonly Element[]): DOMRect | null {
  if (!rect) return null;
  let { left, top, right, bottom } = rect;
  for (const pane of [document.documentElement, ...panes]) {
    const box = pane === document.documentElement ? new DOMRect(0, 0, innerWidth, innerHeight) : pane.getBoundingClientRect();
    left = Math.max(left, box.left);
    top = Math.max(top, box.top);
    right = Math.min(right, box.right);
    bottom = Math.min(bottom, box.bottom);
  }
  return right - left > 0 && bottom - top > 0 ? new DOMRect(left, top, right - left, bottom - top) : null;
}

function panesOf(node: Element): Element[] {
  const panes: Element[] = [];
  for (let around = node.parentElement; around && around !== document.body; around = around.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(around).overflow)) panes.push(around);
  }
  return panes;
}

/** The free side nearest to the element, clear of the trays. */
export function placeBar(at: DOMRect, bar: { width: number; height: number }, view: { width: number; height: number }, trays: readonly DOMRect[]) {
  const clamp = (value: number, max: number) => Math.max(GAP, Math.min(value, max - GAP));
  const x = clamp(at.left + at.width / 2 - bar.width / 2, view.width - bar.width);
  const y = clamp(at.top + at.height / 2 - bar.height / 2, view.height - bar.height);
  const spots = [
    { left: x, top: at.top - bar.height - GAP },
    { left: x, top: at.bottom + GAP },
    { left: at.right + GAP, top: y },
    { left: at.left - bar.width - GAP, top: y },
    // Taller than the window: inside, at its top.
    { left: x, top: clamp(at.top + GAP, view.height - bar.height) },
    ...trays.flatMap((tray) => [{ left: x, top: tray.top - bar.height - GAP }, { left: x, top: tray.bottom + GAP }]),
  ].filter((spot) => spot.left >= GAP - 1 && spot.top >= GAP - 1 && spot.left + bar.width <= view.width - GAP + 1 && spot.top + bar.height <= view.height - GAP + 1);
  return spots.find((spot) => trays.every((tray) => spot.left + bar.width <= tray.left || spot.left >= tray.right || spot.top + bar.height <= tray.top || spot.top >= tray.bottom))
    ?? spots[0] ?? { left: x, top: y };
}

export function UiCustomizeTargets({ host, onUndrawn }: { host: Element; onUndrawn: (list: MovableSpec[]) => void }) {
  const api = useUiCustomize();
  const latest = useRef(api);
  latest.current = api;
  const stops = useRef<EditStops | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ node: HTMLElement; panes: Element[]; at: DOMRect | null } | null>(null);
  const drag = useRef<{ spec: MovableSpec; x: number; y: number; drop: Drop | null } | null>(null);
  const [, drew] = useState(0);
  /** The keyboard asked for the bar: it goes in as soon as the bar has its place. */
  const enter = useRef(false);
  const { selected } = api;
  const id = selected?.id ?? null;
  const zoneId = selected?.zoneId;

  const hold = useCallback((node: HTMLElement | null) => {
    anchor.current = node ? { node, panes: panesOf(node), at: rectOf(node) } : null;
  }, []);

  const pick = useCallback((node: HTMLElement | null) => {
    const spec = specOf(node);
    enter.current = false;
    hold(spec ? node : null);
    latest.current.select(spec ? { zoneId: spec.zoneId, id: spec.id } : null);
  }, [hold]);

  const focusOn = useCallback((node: HTMLElement | null) => {
    stops.current?.of(node)?.focus({ preventScroll: true });
  }, []);

  /** After a change of the draft: the element is drawn elsewhere, sometimes anew. */
  const follow = useCallback((spec: MovableSpec, focus: boolean) => requestAnimationFrame(() => {
    const node = nodeOf(spec.zoneId, spec.id, anchor.current?.at);
    if (!node) return;
    if (latest.current.selected?.id === spec.id) hold(node);
    // Enter pressed right after an arrow: the bar has the focus already.
    if (!focus || enter.current || bar.current?.contains(document.activeElement)) return;
    focusOn(node);
    node.firstElementChild?.scrollIntoView?.({ block: "nearest" });
  }), [focusOn, hold]);

  const step = useCallback((spec: MovableSpec, delta: -1 | 1, along: boolean, focus: boolean) => {
    if (!canMove(spec)) return;
    if (!focus || !(!along && stepPlace(latest.current, spec, delta))) stepElement(latest.current, spec, delta, along);
    follow(spec, focus);
  }, [follow]);

  const conceal = useCallback((node: HTMLElement, spec: MovableSpec) => {
    const list = neighbours(latest.current, spec);
    const at = list.indexOf(spec.id);
    const next = list[at + 1] ?? list[at - 1];
    const from = rectOf(node);
    if (spec.visibility) spec.visibility.toggle();
    else latest.current.hide(spec.zoneId, spec.id);
    if (spec.visibility) return;
    pick(null);
    requestAnimationFrame(() => {
      const beside = next ? nodeOf(spec.zoneId, next, from) : null;
      if (beside && stops.current?.of(beside)) focusOn(beside);
      else document.querySelector<HTMLElement>(`[data-ui-customize-restore="${CSS.escape(spec.id)}"]`)?.focus({ preventScroll: true });
    });
  }, [focusOn, pick]);

  useLayoutEffect(() => {
    const edit = new EditStops((undrawn) => {
      // Drawn anew, the element being set takes its solid outline back.
      stops.current?.mark(anchor.current?.node ?? null, drag.current ? "dragging" : "selected");
      onUndrawn(undrawn);
    });
    stops.current = edit;
    return () => { edit.close(); stops.current = null; pointAt(null); };
  }, [onUndrawn]);

  // The element the gesture that opened the mode pointed at.
  useLayoutEffect(() => {
    if (!zoneId || !id) { hold(null); stops.current?.mark(null, "selected"); return; }
    const held = specOf(anchor.current?.node);
    if (!anchor.current?.node.isConnected || held?.zoneId !== zoneId || held.id !== id) {
      const by = pointedNode();
      const spec = specOf(by);
      const node = by?.isConnected && spec?.zoneId === zoneId && spec.id === id ? by : nodeOf(zoneId, id);
      hold(node);
      if (!document.activeElement || document.activeElement === document.body) focusOn(node);
    }
    stops.current?.mark(anchor.current?.node ?? null, "selected");
    drew((n) => n + 1);
  }, [zoneId, id, hold, focusOn]);

  // The bar follows its element: a scroll, a reply being written, a move.
  useEffect(() => {
    if (!id || !zoneId) return;
    let frame = 0;
    let last = "";
    let known = "";
    const place = () => {
      frame = requestAnimationFrame(place);
      let held = anchor.current;
      if (!held?.node.isConnected || !specOf(held.node)) {
        const by = pointedNode();
        const again = by?.isConnected && specOf(by)?.zoneId === zoneId && specOf(by)?.id === id ? by : nodeOf(zoneId, id, held?.at);
        if (again) {
          hold(again);
          held = anchor.current;
          stops.current?.mark(again, "selected");
          drew((n) => n + 1);
        }
      }
      const node = bar.current;
      if (!node) return;
      // The element says something else now (its own switch, its neighbours): so does the bar.
      const said = specOf(held?.node);
      const now = said ? JSON.stringify([said.label, said.list, said.slot, said.visibility?.shown]) : known;
      if (known && now !== known) drew((n) => n + 1);
      known = now;
      const rect = held?.node.isConnected ? rectOf(held.node) : null;
      if (held && rect) held.at = rect;
      const shown = held && seen(rect, held.panes);
      const show = Boolean(shown) && !drag.current;
      const spot = shown && placeBar(shown, { width: node.offsetWidth, height: node.offsetHeight }, { width: innerWidth, height: innerHeight },
        [...document.querySelectorAll("[data-ui-customize-chrome] > *")].map((tray) => tray.getBoundingClientRect()));
      const next = `${show}${spot?.left},${spot?.top}`;
      if (next !== last) {
        last = next;
        node.style.visibility = show ? "" : "hidden";
        if (spot) node.style.translate = `${Math.round(spot.left)}px ${Math.round(spot.top)}px`;
      }
      if (enter.current && show && node.dataset.uiCustomizeBar === said?.id) {
        // Reduced motion gives every property a brief transition: it can take a frame to be there.
        const first = node.querySelector("button");
        first?.focus();
        enter.current = first !== null && document.activeElement !== first;
      }
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [zoneId, id, hold]);

  useEffect(() => {
    let press: Press | null = null;
    let answered = 0;
    let frame = 0;
    const own = (target: EventTarget | null) => target instanceof Element && target.closest(OWN) !== null;
    const element = (event: MouseEvent) => (event.target instanceof Element ? event.target : null);

    const aim = () => {
      const held = drag.current;
      const mark = line.current;
      if (!held) return;
      frame = requestAnimationFrame(aim);
      // Near the edge of its pane, the pane goes on.
      const pane = anchor.current?.panes.find((node) => node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY));
      const edge = pane?.getBoundingClientRect();
      if (pane && edge) {
        if (held.y < Math.max(edge.top, 0) + EDGE_PX) pane.scrollTop -= 8;
        else if (held.y > Math.min(edge.bottom, innerHeight) - EDGE_PX) pane.scrollTop += 8;
      }
      const seat = held.spec.zoneId === "composerBar" && held.spec.id === "usage"
        ? [...document.querySelectorAll<HTMLElement>("[data-composer-drop]")].find((node) => {
          const r = node.getBoundingClientRect();
          return held.x >= r.left && held.x <= r.right && held.y >= r.top && held.y <= r.bottom;
        }) : undefined;
      const onto = seat ? null : dropTarget(held.spec, pathAt(held.x, held.y));
      held.drop = seat ? { place: seat.dataset.composerDrop as "above" | "below" } : onto ? { onto } : null;
      if (!mark) return;
      const from = anchor.current?.at;
      const node = onto && nodeOf(onto.zoneId, onto.id, new DOMRect(held.x, held.y, 0, 0));
      const at = seat?.getBoundingClientRect() ?? (node && rectOf(node));
      mark.hidden = !at;
      if (!at || !from) return;
      const order = latest.current.draft.zones[held.spec.zoneId].order;
      const after = !seat && order.indexOf(held.spec.id) < order.indexOf(onto!.id);
      const row = !seat && Math.min(at.bottom, from.bottom) - Math.max(at.top, from.top) > Math.min(at.height, from.height) / 2;
      Object.assign(mark.style, row
        ? { left: `${(after ? at.right : at.left) - 1}px`, top: `${at.top}px`, width: "3px", height: `${at.height}px` }
        : { left: `${at.left}px`, top: `${(after || seat?.dataset.composerDrop === "below" ? at.bottom : at.top) - 1}px`, width: `${at.width}px`, height: "3px" });
    };

    const lift = (event: PointerEvent, node: HTMLElement) => {
      const spec = specOf(node);
      if (!spec || !canMove(spec)) return;
      if (anchor.current?.node !== node) pick(node);
      drag.current = { spec, x: event.clientX, y: event.clientY, drop: null };
      latest.current.setDragging({ zoneId: spec.zoneId, id: spec.id });
      stops.current?.mark(node, "dragging");
      document.documentElement.setAttribute("data-ui-dragging", "");
      aim();
    };
    const release = (drop: boolean) => {
      const held = drag.current;
      if (!held) return;
      cancelAnimationFrame(frame);
      drag.current = null;
      if (line.current) line.current.hidden = true;
      document.documentElement.removeAttribute("data-ui-dragging");
      latest.current.setDragging(null);
      stops.current?.mark(anchor.current?.node ?? null, "selected");
      if (!drop || !held.drop) return;
      if ("place" in held.drop) latest.current.setPlacement(held.drop.place);
      else dropElement(latest.current, held.spec, held.drop.onto);
      follow(held.spec, false);
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0 || event.ctrlKey) return;
      const target = element(event);
      if (target?.closest("[data-ui-customize-grip]")) {
        press = { node: anchor.current?.node ?? null, x: event.clientX, y: event.clientY, id: event.pointerId, again: false, drags: true };
        return;
      }
      press = null;
      if (own(target)) return;
      const node = elementAt(target, event.clientX, event.clientY);
      if (!node) {
        if (latest.current.selected && !target?.closest("[data-ui-customize-chrome]")) pick(null);
        return;
      }
      event.stopPropagation();
      press = { node, x: event.clientX, y: event.clientY, id: event.pointerId, again: node === anchor.current?.node, drags: event.pointerType === "mouse" };
    };
    // A menu, or the Inbox, closes on a press outside it. A press on what the
    // mode draws over the app is not one: read on the window, before any of them.
    const onFloat = (event: PointerEvent | MouseEvent) => {
      if (!element(event)?.closest(FLOATS)) return;
      if (event.type === "pointerdown") onPointerDown(event as PointerEvent);
      event.stopPropagation();
    };
    const onPointerMove = (event: PointerEvent) => {
      if (drag.current) {
        event.preventDefault();
        Object.assign(drag.current, { x: event.clientX, y: event.clientY });
        return;
      }
      if (!press?.node || press.id !== event.pointerId || Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_PX) return;
      if (press.drags) lift(event, press.node);
      else press = null;
    };
    const onPointerUp = (event: PointerEvent) => {
      const now = press;
      if (event.pointerId !== now?.id) return;
      press = null;
      answered = Date.now();
      if (drag.current) {
        // The last move may not have been drawn yet.
        Object.assign(drag.current, { x: event.clientX, y: event.clientY });
        aim();
        release(true);
        return;
      }
      if (!now.node || element(event)?.closest("[data-ui-customize-grip]")) return;
      event.stopPropagation();
      const around = now.again ? now.node.parentElement?.closest<HTMLElement>(EDIT) : null;
      const node = around ?? now.node;
      pick(node);
      focusOn(node);
    };
    const onCancel = () => { press = null; release(false); };
    // The mouse events and the click of a press on an element are the mode's.
    const onMouse = (event: MouseEvent) => {
      const target = element(event);
      if (own(target) || event.button !== 0 || event.ctrlKey) return;
      const node = elementAt(target, event.clientX, event.clientY) ?? (event.detail === 0 ? target?.closest<HTMLElement>(EDIT) : null);
      if (!node) return;
      event.preventDefault();
      event.stopPropagation();
      // A screen reader presses with a click alone.
      if (event.type === "click" && Date.now() - answered > 700) { pick(node); focusOn(node); }
    };
    const onDragStart = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(EDIT)) { event.preventDefault(); event.stopPropagation(); }
    };
    const onKey = (event: KeyboardEvent) => {
      if (drag.current && event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCancel();
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (own(target)) return;
      const node = [...ancestors(target)].find((around) => stops.current?.of(around) === target) ?? target?.closest<HTMLElement>(EDIT) ?? null;
      const spec = specOf(node);
      if (!node || !spec || event.metaKey || event.ctrlKey || event.altKey || ["Tab", "Escape", "Shift", "ContextMenu"].includes(event.key) || /^F\d+$/.test(event.key)) return;
      // The page still scrolls under the element that has the focus.
      if (FIELD_KEYS.has(event.key) && !target?.matches("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter" || event.key === " ") {
        pick(node);
        enter.current = true;
      } else if (event.key.startsWith("Arrow")) {
        step(spec, event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1, event.key === "ArrowLeft" || event.key === "ArrowRight", true);
      } else if ((event.key === "Delete" || event.key === "Backspace") && canHide(spec)) conceal(node, spec);
    };
    const on = (type: string, listener: (event: never) => void) => {
      document.addEventListener(type, listener as EventListener, true);
      return () => document.removeEventListener(type, listener as EventListener, true);
    };
    const off = [
      on("pointerdown", onPointerDown), on("pointermove", onPointerMove), on("pointerup", onPointerUp), on("pointercancel", onCancel),
      on("contextmenu", () => { press = null; release(false); }),
      on("mousedown", onMouse), on("mouseup", onMouse), on("click", onMouse), on("dblclick", onMouse),
      on("dragstart", onDragStart), on("keydown", onKey),
    ];
    window.addEventListener("blur", onCancel);
    for (const type of ["pointerdown", "mousedown"] as const) window.addEventListener(type, onFloat, true);
    return () => {
      off.forEach((stop) => stop());
      window.removeEventListener("blur", onCancel);
      for (const type of ["pointerdown", "mousedown"] as const) window.removeEventListener(type, onFloat, true);
      release(false);
    };
  }, [conceal, focusOn, follow, pick, step]);

  const node = anchor.current?.node ?? null;
  const spec = id && node?.isConnected ? specOf(node) : undefined;
  const onBarKey = (event: ReactKeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      focusOn(node);
      pick(null);
      return;
    }
    if (!spec || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    step(spec, event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1, event.key === "ArrowLeft" || event.key === "ArrowRight", false);
  };
  const list = spec ? neighbours(api, spec) : [];
  const shown = spec?.visibility?.shown ?? true;
  const button = "ui-icon-button size-9 touch:size-11 aria-disabled:opacity-35";
  return createPortal(<>
    <div ref={line} hidden data-ui-customize-line="" aria-hidden="true" className="pointer-events-none fixed z-[60] rounded-full bg-ink" />
    {spec && (
      <div ref={bar} key={`${spec.zoneId}:${spec.id}`} role="toolbar" aria-label={spec.label} data-ui-customize-bar={spec.id} data-ui-customize-bar-zone={spec.zoneId}
        style={{ visibility: "hidden" }} onKeyDown={onBarKey}
        className="animate-pop-in fixed left-0 top-0 z-[60] flex h-11 max-w-[calc(100vw-16px)] items-center gap-0.5 rounded-2xl border border-hairline bg-panel pl-3.5 pr-1 text-ink shadow-lg touch:h-[52px]">
        <span data-ui-customize-bar-name="" className="mr-1.5 min-w-0 max-w-[12rem] truncate text-[13px] font-semibold">{spec.label}</span>
        {(canMove(spec) || canHide(spec)) && <span aria-hidden="true" className="mr-0.5 h-5 w-px shrink-0 bg-hairline" />}
        {canMove(spec) && <>
          <button type="button" data-ui-customize-grip="" aria-label={t("ui.customize.dragItem", { name: spec.label })} aria-keyshortcuts="ArrowUp ArrowDown" title={t("ui.customize.dragHint")}
            className={cn(button, "cursor-grab touch-none")}>
            <GripVertical size={16} aria-hidden="true" />
          </button>
          <button type="button" data-ui-movable-step="up" aria-disabled={!canStep(api, spec, -1)} onClick={() => step(spec, -1, false, false)}
            aria-label={t("ui.customize.moveUpItem", { name: spec.label })} title={t("ui.customize.moveUp")} className={button}>
            <ChevronUp size={18} aria-hidden="true" />
          </button>
          <button type="button" data-ui-movable-step="down" aria-disabled={!canStep(api, spec, 1)} onClick={() => step(spec, 1, false, false)}
            aria-label={t("ui.customize.moveDownItem", { name: spec.label })} title={t("ui.customize.moveDown")} className={button}>
            <ChevronDown size={18} aria-hidden="true" />
          </button>
        </>}
        {canHide(spec) && node && (
          <button type="button" data-ui-movable-hide={shown ? spec.id : undefined} data-ui-movable-show={shown ? undefined : spec.id} onClick={() => conceal(node, spec)}
            aria-label={t(shown ? "ui.customize.hideItem" : "ui.customize.showItem", { name: spec.label })} title={t(shown ? "ui.customize.hideItem" : "ui.customize.showItem", { name: spec.label })} className={button}>
            {shown ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          </button>
        )}
        <span className="sr-only" aria-live="polite">{canMove(spec) && list.includes(spec.id) ? `${list.indexOf(spec.id) + 1} / ${list.length}` : ""}</span>
      </div>
    )}
  </>, host);
}

function* ancestors(target: Element | null): Generator<HTMLElement> {
  for (let node = target?.closest<HTMLElement>(EDIT) ?? null; node; node = node.parentElement?.closest<HTMLElement>(EDIT) ?? null) yield node;
}
