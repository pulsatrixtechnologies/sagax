/** Overlay scrollbars that fade when unused (macOS and the reference design style, 2026-10-18).
 *
 * The native bars are hidden everywhere (`scrollbar-width: none` in
 * styles.css), so no scroller reserves a gutter and nothing shifts when a bar
 * appears. One thin thumb per axis is drawn over the edge of whichever
 * element the person is scrolling: it shows while that element scrolls under
 * a wheel, touch, key or drag, or while the pointer rests on the bar's strip
 * along the edge, and fades out IDLE_MS after the last of those. The thumb
 * can be dragged. Scrolling itself stays native (keyboard, trackpad, wheel,
 * scrollIntoView), and the thumb is aria-hidden like a native bar.
 *
 * The element being scrolled wears SCROLLING_CLASS while its bar shows.
 * Programmatic scrolls (the chat following a stream) do not show the bar.
 * Hibou 98 keeps its classic 16px bars (src/styles/retro98.css); the
 * terminal draws its own; `data-native-scrollbar` opts an element out.
 *
 * Layering (2026-11-04): the thumb is a fixed part at the end of <body>, so
 * it paints at the stacking level of the scroller it belongs to, never
 * higher (scrollerLayer). A menu, popover or dialog above that scroller
 * paints above its bar too. A thumb part that would still cross an open
 * menu, listbox or popover the scroller is not part of hides while that
 * overlay is open (OVERLAY_SELECTOR).
 */

import { barHeld } from "./bottom-follow";

export const SCROLLING_CLASS = "is-scrolling";
export const IDLE_MS = 1000;
/** A scroll this soon after a wheel, touch, key or drag counts as the person's. */
export const GESTURE_WINDOW_MS = 800;
/** Width of the strip along the edge that reveals the bar on hover. */
export const HOVER_STRIP_PX = 12;
const INSET_PX = 2;
const MIN_THUMB_PX = 32;
/** Width of a thumb's hit area; the visible pill is thinner (styles.css). */
const HIT_PX = 10;

type Axis = "y" | "x";

/** Lowest level of a thumb: over a scroller that sits in the page's own flow. */
export const THUMB_BASE_LAYER = 1;
/** Open overlays a scrollbar never paints over (menus, listboxes, popovers). */
const OVERLAY_SELECTOR = '[role="menu"], [role="listbox"], [role="dialog"]:not(dialog), [data-task-picker-menu]';

/** z-index of the stacking context `style` makes, or null when it makes none. */
function contextLayer(style: CSSStyleDeclaration, parent: CSSStyleDeclaration | null): number | null {
  const z = style.zIndex;
  const placed = style.position !== "static" || Boolean(parent && /(flex|grid)$/.test(parent.display));
  if (z && z !== "auto" && placed) return Number.parseInt(z, 10) || 0;
  if (style.position === "fixed" || style.position === "sticky") return 0;
  if ((style.opacity && Number(style.opacity) < 1) || (style.transform && style.transform !== "none")
    || (style.filter && style.filter !== "none") || style.isolation === "isolate") return 0;
  return null;
}

/** The stacking level `el` paints at under `host` (body or an open dialog):
 * the z-index of its outermost stacking context below the host, at least
 * THUMB_BASE_LAYER. A thumb at this level, appended last to the host, paints
 * over its own scroller and under anything layered above it. */
export function scrollerLayer(el: Element, host: Element, win: Window): number {
  let layer: number | null = null;
  let node: Element | null = el;
  while (node && node !== host && node !== host.ownerDocument.documentElement) {
    const parent: Element | null = node.parentElement;
    const found = contextLayer(win.getComputedStyle(node), parent ? win.getComputedStyle(parent) : null);
    if (found !== null) layer = found;
    node = parent;
  }
  return Math.max(THUMB_BASE_LAYER, layer ?? 0);
}

interface Box { left: number; top: number; right: number; bottom: number }
const crosses = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

export function queryOpenOverlays(doc: Document): NodeListOf<Element> {
  try {
    return doc.querySelectorAll(`${OVERLAY_SELECTOR}, [popover]:popover-open`);
  } catch {
    return doc.querySelectorAll(OVERLAY_SELECTOR);
  }
}

export interface ThumbInput {
  /** scrollHeight or scrollWidth */
  scrollSize: number;
  /** clientHeight or clientWidth */
  clientSize: number;
  /** scrollTop or scrollLeft (absolute value, so RTL negative offsets work) */
  scrollPos: number;
  /** Length of the strip the thumb runs along, in px. */
  trackLength: number;
  minThumb?: number;
}

/** Thumb size and offset along its track, or null when nothing overflows. */
export function thumbGeometry({ scrollSize, clientSize, scrollPos, trackLength, minThumb = MIN_THUMB_PX }: ThumbInput): { size: number; offset: number } | null {
  const range = scrollSize - clientSize;
  if (range < 1 || clientSize <= 0 || trackLength <= 0) return null;
  const size = Math.min(trackLength, Math.max(Math.min(minThumb, trackLength), (clientSize / scrollSize) * trackLength));
  const travel = trackLength - size;
  const ratio = Math.min(1, Math.max(0, Math.abs(scrollPos) / range));
  return { size, offset: travel * ratio };
}

/** Scroll distance for a thumb dragged by `delta` px. */
export function scrollDeltaForThumbDelta(delta: number, input: ThumbInput): number {
  const geometry = thumbGeometry(input);
  if (!geometry) return 0;
  const travel = input.trackLength - geometry.size;
  if (travel <= 0) return 0;
  return delta * ((input.scrollSize - input.clientSize) / travel);
}

/** Keys that scroll the focused element or the one under it. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", " "]);

function isEditable(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  const el = target as HTMLElement;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

function scrollsOn(style: CSSStyleDeclaration, axis: Axis): boolean {
  const value = axis === "y" ? style.overflowY : style.overflowX;
  return value === "auto" || value === "scroll" || value === "overlay";
}

function overflows(el: Element, axis: Axis): boolean {
  return axis === "y" ? el.scrollHeight - el.clientHeight >= 1 : el.scrollWidth - el.clientWidth >= 1;
}

function optedOut(el: Element): boolean {
  return Boolean(el.closest("[data-native-scrollbar], .xterm, [data-overlay-scrollbar-part]"));
}

function overlayDisabled(doc: Document): boolean {
  return doc.documentElement?.dataset.skin === "retro98";
}

/** The ancestors of `el`, up to `host`, that cut off what leaves them, and on
 * which axis: the composer's frame clips in width only, and its menus open
 * above it (#11362). */
function clippers(el: Element, position: string, host: Element, win: Window): { node: Element; x: boolean; y: boolean }[] {
  const found: { node: Element; x: boolean; y: boolean }[] = [];
  const cuts = (overflow: string) => /auto|scroll|hidden|clip|overlay/.test(overflow);
  for (let node = el.parentElement; node && node !== win.document.body && position !== "fixed"; node = node.parentElement) {
    const style = win.getComputedStyle(node);
    // An absolute box is cut only from the ancestor that places it.
    if (position === "absolute" && style.position === "static" && (style.transform || "none") === "none") continue;
    const [x, y] = [cuts(style.overflowX), cuts(style.overflowY)];
    if (style.display !== "contents" && (x || y)) found.push({ node, x, y });
    if (node === host) break;
    position = style.position;
  }
  return found;
}

interface Part {
  axis: Axis;
  node: HTMLDivElement;
}

/** Install the controller on a document. Returns an uninstall function. */
export function installOverlayScrollbars(doc: Document = document): () => void {
  const win = doc.defaultView;
  if (!win || !doc.body) return () => undefined;

  let active: Element | null = null;
  let hovering = false;
  let dragging: { axis: Axis; start: number; startScroll: number; pointerId: number } | null = null;
  let lastGesture = Number.NEGATIVE_INFINITY;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let frame = 0;

  const parts: Part[] = (["y", "x"] as const).map((axis) => {
    const node = doc.createElement("div");
    node.dataset.overlayScrollbarPart = axis;
    node.setAttribute("aria-hidden", "true");
    node.className = "overlay-scrollbar-thumb";
    node.dataset.axis = axis;
    return { axis, node };
  });

  const host = (el: Element): Element => el.closest("dialog[open]") ?? doc.body;

  function hide() {
    attributes.disconnect();
    resize.disconnect();
    track = null;
    for (const part of parts) part.node.dataset.visible = "false";
    if (active) active.classList.remove(SCROLLING_CLASS);
  }

  function clearIdle() {
    if (idleTimer != null) clearTimeout(idleTimer);
    idleTimer = null;
  }

  function scheduleIdle() {
    clearIdle();
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (hovering || dragging) return;
      hide();
    }, IDLE_MS);
  }

  function measureTrack(el: Element) {
    const target = host(el);
    const style = win!.getComputedStyle(el);
    const table = el.hasAttribute("data-table-scroll");
    const pane = table || el.classList.contains("code-fence") ? el.closest("[data-transcript-viewport]") : null;
    const viewport = pane && win!.getComputedStyle(pane);
    // Rectangles and the pointer are in window pixels, the thumb's own style in
    // the pixels of a page the text size zooms (#11362). A browser that does not
    // report the zoom also leaves it out of its rectangles.
    const zoom = target.currentCSSZoom ?? 1;
    const px = (length: string) => (parseFloat(length) || 0) * zoom;
    return {
      zoom, pane, clips: clippers(el, style.position, target, win!),
      insetTop: viewport ? px(viewport.scrollPaddingTop) : 0,
      insetBottom: viewport ? px(viewport.scrollPaddingBottom) : 0,
      target, layer: String(scrollerLayer(el, target, win!)),
      ink: style.getPropertyValue("--color-ink").trim(),
      top: px(table ? style.scrollPaddingTop : style.getPropertyValue("--glass-top")),
      bottom: px(style.getPropertyValue("--glass-bottom")),
      rtl: style.direction === "rtl", y: scrollsOn(style, "y"), x: scrollsOn(style, "x"),
    };
  }

  let track: ReturnType<typeof measureTrack> | null = null;
  function invalidateTrack() {
    track = null;
    if (active?.classList.contains(SCROLLING_CLASS)) requestPaint();
  }
  const resize = new win.ResizeObserver(invalidateTrack);
  const attributes = new win.MutationObserver(invalidateTrack);

  function tracks(el: Element) {
    // Content can grow without resizing the viewport. Keep overflow live.
    const info = track ??= measureTrack(el);
    const { top, bottom, rtl, zoom } = info;
    const [inset, hit, corner] = [INSET_PX * zoom, HIT_PX * zoom, 8 * zoom];
    // A sibling can move the scroller without triggering ResizeObserver.
    const rect = el.getBoundingClientRect();
    // A fixed thumb escapes what clips its scroller. Keep it on the part that
    // shows: inside the window, every ancestor on the axis it clips and, for a
    // message table or code block, between the header and the composer.
    const pane = info.pane?.getBoundingClientRect();
    const shown = { left: Math.max(rect.left, 0), top: Math.max(rect.top, 0),
      right: Math.min(rect.right, win!.innerWidth), bottom: Math.min(rect.bottom, win!.innerHeight) };
    for (const clip of info.clips) {
      const around = clip.node.getBoundingClientRect();
      if (clip.x) {
        shown.left = Math.max(shown.left, around.left);
        shown.right = Math.min(shown.right, around.right);
      }
      if (clip.y) {
        shown.top = Math.max(shown.top, around.top);
        shown.bottom = Math.min(shown.bottom, around.bottom);
      }
    }
    const start = Math.max(rect.top + top, shown.top, pane ? pane.top + info.insetTop : shown.top);
    const end = Math.min(shown.bottom, pane ? pane.bottom - info.insetBottom : shown.bottom);
    const x = info.x && end - start >= hit + inset && overflows(el, "x");
    const y = info.y && shown.right - shown.left >= hit + inset && overflows(el, "y");
    return {
      ...info,
      y: { visible: y, length: end - start - bottom - inset * 2 - (x ? corner : 0),
        start: start + inset, cross: rtl ? shown.left + inset : shown.right - inset - hit },
      x: { visible: x, length: shown.right - shown.left - inset * 2 - (y ? corner : 0),
        start: shown.left + inset, cross: end - inset - hit },
    };
  }

  function input(el: Element, axis: Axis, trackLength: number, zoom: number): ThumbInput {
    const minThumb = MIN_THUMB_PX * zoom;
    return axis === "y"
      ? { scrollSize: el.scrollHeight, clientSize: el.clientHeight, scrollPos: el.scrollTop, trackLength, minThumb }
      : { scrollSize: el.scrollWidth, clientSize: el.clientWidth, scrollPos: el.scrollLeft, trackLength, minThumb };
  }

  function paint() {
    frame = 0;
    const el = active;
    if (!el || !el.isConnected) {
      hide();
      return;
    }
    const bars = tracks(el);
    const { target, ink, layer, zoom } = bars;
    const hit = HIT_PX * zoom;
    const translate = target === doc.body && el.hasAttribute("data-transcript-viewport");
    const overlays = Array.from(queryOpenOverlays(doc))
      .filter(overlay => !overlay.contains(el))
      .map(overlay => overlay.getBoundingClientRect())
      .filter(rect => rect.width > 0 && rect.height > 0);

    // Compute both hit boxes in viewport coordinates before touching either thumb.
    const positions = parts.map(({ axis }) => {
      const t = bars[axis];
      const geometry = t.visible && thumbGeometry(input(el, axis, t.length, zoom));
      if (!geometry) return null;
      const vertical = axis === "y";
      const left = vertical ? t.cross : t.start + geometry.offset;
      const top = vertical ? t.start + geometry.offset : t.cross;
      const box = { left, top, right: left + (vertical ? hit : geometry.size),
        bottom: top + (vertical ? geometry.size : hit) };
      return { left, top, size: geometry.size,
        visible: !overlays.some(rect => crosses(rect, box)) };
    });

    parts.forEach(({ axis, node }, index) => {
      const position = positions[index];
      if (!position) {
        node.dataset.visible = "false";
        return;
      }
      const { visible } = position;
      const [left, top, size] = [position.left / zoom, position.top / zoom, position.size / zoom];
      if (node.parentElement !== target) target.appendChild(node);
      node.style.zIndex = layer;
      if (ink) node.style.setProperty("--overlay-scrollbar-ink", ink);
      node.style.height = axis === "y" ? `${size}px` : "";
      node.style.width = axis === "x" ? `${size}px` : "";
      node.dataset.side = axis === "y" && bars.rtl ? "left" : "right";
      node.style.translate = translate ? `${left}px ${top}px` : "";
      node.style.left = translate ? "0px" : `${left}px`;
      node.style.top = translate ? "0px" : `${top}px`;
      node.dataset.visible = String(visible);
    });

    // A dialog can be a containing block. No property list names every
    // cause: measure where the thumbs landed, both reads first.
    if (target === doc.body) return;
    const landed = parts.map(({ node }, index) => positions[index] && node.getBoundingClientRect());
    parts.forEach(({ node }, index) => {
      const position = positions[index];
      const placed = landed[index];
      if (!position || !placed) return;
      const dx = position.left - placed.left;
      const dy = position.top - placed.top;
      if (Math.abs(dx) > 0.5) node.style.left = `${(position.left + dx) / zoom}px`;
      if (Math.abs(dy) > 0.5) node.style.top = `${(position.top + dy) / zoom}px`;
    });
  }

  function requestPaint() {
    if (frame) return;
    frame = win!.requestAnimationFrame(paint);
  }

  /** Show the bar on `el` and restart the fade timer. */
  function activate(el: Element) {
    if (overlayDisabled(doc) || optedOut(el)) return;
    if (active && active !== el) active.classList.remove(SCROLLING_CLASS);
    if (active !== el || !el.classList.contains(SCROLLING_CLASS)) {
      active = el;
      track = null;
      attributes.disconnect();
      resize.disconnect();
      el.classList.add(SCROLLING_CLASS);
      resize.observe(el);
      for (let node: Element | null = el; node; node = node.parentElement) {
        // Any attribute: a rule can hang the ink, the zoom or the overflow on
        // a data-* one (the skin's tint, the text size) while the bar shows.
        attributes.observe(node, { attributes: true });
      }
    }
    requestPaint();
    if (!hovering && !dragging) scheduleIdle();
    else clearIdle();
  }

  const gesture = () => {
    lastGesture = Date.now();
  };

  const onKey = (event: KeyboardEvent) => {
    if (!SCROLL_KEYS.has(event.key)) return;
    if (event.key === " " && isEditable(event.target)) return;
    gesture();
  };

  const onScroll = (event: Event) => {
    const raw = event.target;
    const el = raw === doc || raw === doc.defaultView ? doc.scrollingElement : (raw as Element | null);
    if (!el || typeof (el as Element).getBoundingClientRect !== "function") return;
    if (edges.some(edge => edge.el !== el && el.contains(edge.el))) resetEdges();
    if (active && el !== active && el.contains(active)) invalidateTrack();
    if (el === active && (el.classList.contains(SCROLLING_CLASS) || dragging)) {
      // Already showing: keep it in step with the content.
      requestPaint();
      if (!hovering && !dragging) scheduleIdle();
      return;
    }
    if (Date.now() - lastGesture > GESTURE_WINDOW_MS) return;
    activate(el);
  };

  let edgeTarget: EventTarget | null = null;
  const edges: { el: Element; rtl: boolean; x: boolean; y: boolean }[] = [];
  const resetEdges = () => { edgeTarget = null; edges.length = 0; };
  const edgeAttributes = new win.MutationObserver(resetEdges);

  /** Cache candidates, not the hit: the pointer can reach either edge on the same target. */
  function scrollerAtEdge(target: EventTarget | null, x: number, y: number): Element | null {
    if (!(target instanceof win!.Element)) return null;
    if (target !== edgeTarget) {
      edgeTarget = target;
      edges.length = 0;
      edgeAttributes.disconnect();
      for (let el: Element | null = target; el && el !== doc.documentElement; el = el.parentElement) {
        edgeAttributes.observe(el, { attributes: true });
        const style = win!.getComputedStyle(el);
        const horizontal = scrollsOn(style, "x");
        const vertical = scrollsOn(style, "y");
        if (!vertical && !horizontal) continue;
        edges.push({ el, rtl: style.direction === "rtl", x: horizontal, y: vertical });
      }
    }
    for (const edge of edges) {
      const { el, rtl } = edge;
      const rect = el.getBoundingClientRect();
      const near = rtl ? x - rect.left <= HOVER_STRIP_PX : rect.right - x <= HOVER_STRIP_PX;
      if (edge.y && near && y >= rect.top && y <= rect.bottom && overflows(el, "y")) return el;
      if (edge.x && rect.bottom - y <= HOVER_STRIP_PX && x >= rect.left && x <= rect.right && overflows(el, "x")) return el;
    }
    return null;
  }

  let pendingMove: PointerEvent | null = null;
  let moveFrame = 0;
  const onPointerMove = (event: PointerEvent) => {
    if (dragging || event.pointerType === "touch") return;
    pendingMove = event;
    if (moveFrame) return;
    moveFrame = win!.requestAnimationFrame(() => {
      moveFrame = 0;
      const move = pendingMove;
      pendingMove = null;
      if (!move || overlayDisabled(doc)) return;
      const onThumb = parts.some((part) => part.node === move.target);
      if (onThumb) return;
      const el = scrollerAtEdge(move.target, move.clientX, move.clientY);
      if (el && !optedOut(el)) {
        hovering = true;
        activate(el);
      } else if (hovering) {
        hovering = false;
        scheduleIdle();
      }
    });
  };

  const onLeaveWindow = () => {
    resetEdges();
    edgeAttributes.disconnect();
    if (!hovering) return;
    hovering = false;
    scheduleIdle();
  };

  const listeners: Array<() => void> = [];
  const on = <K extends keyof DocumentEventMap>(type: K, fn: (event: DocumentEventMap[K]) => void, options: AddEventListenerOptions) => {
    doc.addEventListener(type, fn as EventListener, options);
    listeners.push(() => doc.removeEventListener(type, fn as EventListener, options));
  };

  const onResize = () => {
    resetEdges();
    invalidateTrack();
  };
  win.addEventListener("resize", onResize);
  listeners.push(() => win.removeEventListener("resize", onResize));
  on("scroll", onScroll, { capture: true, passive: true });
  on("wheel", gesture, { capture: true, passive: true });
  on("touchmove", gesture, { capture: true, passive: true });
  on("keydown", onKey, { capture: true });
  on("pointermove", onPointerMove, { capture: true, passive: true });
  on("pointerleave", onLeaveWindow, { passive: true });

  for (const part of parts) {
    const { node, axis } = part;
    node.addEventListener("pointerenter", () => {
      hovering = true;
      clearIdle();
    });
    node.addEventListener("pointerleave", () => {
      hovering = false;
      if (!dragging) scheduleIdle();
    });
    node.addEventListener("pointerdown", (event) => {
      if (!active || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      node.setPointerCapture?.(event.pointerId);
      dragging = {
        axis,
        start: axis === "y" ? event.clientY : event.clientX,
        startScroll: axis === "y" ? active.scrollTop : active.scrollLeft,
        pointerId: event.pointerId,
      };
      node.dataset.dragging = "true";
      clearIdle();
      if (axis === "y") barHeld(active, true);
    });
    node.addEventListener("pointermove", (event) => {
      if (!dragging || dragging.axis !== axis || dragging.pointerId !== event.pointerId || !active) return;
      const bars = tracks(active);
      const t = bars[axis];
      const delta = (axis === "y" ? event.clientY : event.clientX) - dragging.start;
      const next = dragging.startScroll + scrollDeltaForThumbDelta(delta, input(active, axis, t.length, bars.zoom));
      if (axis === "y") active.scrollTop = next;
      else active.scrollLeft = next;
      requestPaint();
    });
    const endDrag = (event: PointerEvent) => {
      if (!dragging || dragging.pointerId !== event.pointerId) return;
      dragging = null;
      delete node.dataset.dragging;
      node.releasePointerCapture?.(event.pointerId);
      if (!hovering) scheduleIdle();
      if (axis === "y" && active) barHeld(active, false);
    };
    node.addEventListener("pointerup", endDrag);
    node.addEventListener("pointercancel", endDrag);
  }

  return () => {
    resize.disconnect();
    attributes.disconnect();
    edgeAttributes.disconnect();
    for (const off of listeners) off();
    clearIdle();
    if (frame) win.cancelAnimationFrame(frame);
    if (moveFrame) win.cancelAnimationFrame(moveFrame);
    if (active) active.classList.remove(SCROLLING_CLASS);
    for (const part of parts) part.node.remove();
    active = null;
  };
}
