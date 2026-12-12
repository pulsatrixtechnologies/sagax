import { startTransition, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/* Virtualized list rows (#2755). A long list (the chat transcript, the
   sidebar's bots and threads) keeps one light element per row; only the
   rows near the visible part of their scroller render their content. A row
   far from it holds its last measured height, so the scroll range and the
   reader's position never move, and React does none of its work. The row
   element itself stays in place when its content comes and goes, so the
   transcript's off-screen anchor (use-offscreen-row-anchor.ts) and the
   sidebar's reveal keep watching the same node.

   The scroller is the nearest ancestor marked `data-virtual-root`; without
   one the window is the viewport. A row mounts its content when it comes
   within NEAR_MARGIN of the scroller and drops it past FAR_MARGIN, so a
   reader going back and forth near a boundary never makes rows flicker. */

export const VIRTUAL_ROOT_ATTRIBUTE = "data-virtual-root";
export const NEAR_MARGIN_PX = 1200;
export const FAR_MARGIN_PX = 3000;

/** Remembered heights by row key, kept across switches so a bot opened again
 * lays out its rows at their real size at once. Bounded: the oldest entries
 * go first. */
const rememberedHeights = new Map<string, number>();
const REMEMBERED_LIMIT = 4000;

export function rememberRowHeight(key: string, height: number): void {
  if (!(height >= 0)) return;
  // A zero is no measurement: a row with no box of its own (a test window, a
  // row still off the page) says nothing about its height, and holding that
  // zero would collapse the row (#7337).
  if (!(height > 0)) return;
  rememberedHeights.delete(key);
  rememberedHeights.set(key, Math.round(height));
  if (rememberedHeights.size > REMEMBERED_LIMIT) {
    const oldest = rememberedHeights.keys().next().value;
    if (oldest !== undefined) rememberedHeights.delete(oldest);
  }
}

export function rememberedRowHeight(key: string): number | undefined {
  return rememberedHeights.get(key);
}

/** Pure: the first index that renders at once, counted back from the end of
 * the list until the rows fill `fill` pixels (a remembered height, else the
 * estimate). Rows from there on paint in the first frame of a switch; the
 * rows above wait for their scroller to bring them near. */
export function eagerTailStart(keys: readonly string[], fill: number, estimate: number, height: (key: string) => number | undefined = rememberedRowHeight): number {
  let total = 0;
  for (let index = keys.length - 1; index >= 0; index--) {
    total += height(keys[index]!) ?? estimate;
    if (total >= fill) return index;
  }
  return 0;
}

type WatchZone = "near" | "far" | "visible";
type Listener = (entry: IntersectionObserverEntry, which: WatchZone) => void;

interface Watcher {
  near: IntersectionObserver;
  far: IntersectionObserver;
  visible: IntersectionObserver;
  listeners: Map<Element, Listener>;
  mountWhenIdle: (mount: () => void) => () => void;
}

const watchers = new WeakMap<Element, Watcher>();
let viewportWatcher: Watcher | null = null;

function watcherFor(root: Element | null): Watcher | null {
  if (typeof IntersectionObserver === "undefined") return null;
  const existing = root ? watchers.get(root) : viewportWatcher;
  if (existing) return existing;
  const listeners = new Map<Element, Listener>();
  // A scroller that moves both ways (the Team map canvas pans) marks itself
  // `data-virtual-root="both"`: its margins then reach sideways too.
  const both = root?.getAttribute(VIRTUAL_ROOT_ATTRIBUTE) === "both";
  const deliver = (entries: IntersectionObserverEntry[], zone: WatchZone) => {
    for (const entry of entries) listeners.get(entry.target)?.(entry, zone);
  };
  // Deliver a scroller's lookahead mounts in one idle task and React batch.
  const pending = new Set<() => void>();
  let cancelIdle: (() => void) | undefined;
  const mountWhenIdle = (mount: () => void) => {
    pending.add(mount);
    if (!cancelIdle) {
      const flush = () => {
        cancelIdle = undefined;
        const mounts = [...pending];
        pending.clear();
        for (const run of mounts) run();
      };
      if (typeof requestIdleCallback === "function") {
        const id = requestIdleCallback(flush, { timeout: 120 });
        cancelIdle = () => cancelIdleCallback(id);
      } else {
        const id = window.setTimeout(flush, 1);
        cancelIdle = () => window.clearTimeout(id);
      }
    }
    return () => {
      pending.delete(mount);
      if (pending.size) return;
      cancelIdle?.();
      cancelIdle = undefined;
    };
  };
  const margin = (px: number) => both ? `${px}px` : `${px}px 0px`;
  const near = new IntersectionObserver((entries) => deliver(entries, "near"), { root, rootMargin: margin(NEAR_MARGIN_PX) });
  const far = new IntersectionObserver((entries) => startTransition(() => deliver(entries, "far")), { root, rootMargin: margin(FAR_MARGIN_PX) });
  // A row can cross the viewport edge without crossing the lookahead margin.
  // Visible rows bypass the idle queue and React's transition priority.
  const visible = new IntersectionObserver((entries) => deliver(entries, "visible"), { root, rootMargin: "0px" });
  const watcher = { near, far, visible, listeners, mountWhenIdle };
  if (root) watchers.set(root, watcher);
  else viewportWatcher = watcher;
  return watcher;
}

/** An empty box in a visible list can be measured at zero height. A
 * display: contents or hidden row has neither dimension and carries no new
 * measurement. Treating contents as "far" also creates a mount loop: the
 * placeholder intersects again, and the row immediately comes back (#3122). */
function hasRowBox({ width, height }: Pick<DOMRectReadOnly, "width" | "height">): boolean {
  return width > 0 || height > 0;
}

/* Live rows report their height as it changes, from one shared observer
   that runs after layout. A row going away then needs no measure of its own:
   measuring in the unmount of a whole list (a bot switch) forced one layout
   per row while React was removing them. */
const liveHeights = new WeakMap<Element, (size: Pick<DOMRectReadOnly, "width" | "height">) => void>();
let resizeObserver: ResizeObserver | null = null;

function sizeWatcher(): ResizeObserver | null {
  if (resizeObserver || typeof ResizeObserver === "undefined") return resizeObserver;
  resizeObserver = new ResizeObserver((entries) => {
    // a stand-in observer (tests) may call back with no entries
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      const box = entry.borderBoxSize?.[0];
      liveHeights.get(entry.target)?.(box ? { width: box.inlineSize, height: box.blockSize } : entry.contentRect);
    }
  });
  return resizeObserver;
}

export interface VirtualRowProps {
  /** Stable identity of the row: its remembered height goes by it. */
  rowKey: string;
  /** Renders its content at once (the visible tail, a focused or anchored
   * row) and keeps it while true. */
  eager?: boolean;
  /** Height before the row was ever measured. */
  estimate: number;
  /** Renders its content on the first render, before the scroller says
   * where the row is: a list that must never paint an empty row when it
   * mounts (the sidebar). The scroller still drops it once it is far. */
  initiallyShown?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Attributes the row carries only while its content is away, so a query
   * for the content's own marks (an unread bot, a bot row) still finds it. */
  heldAttributes?: Record<string, string | undefined>;
  children: ReactNode;
}

export function VirtualRow({ rowKey, eager = false, estimate, initiallyShown = false, className, style, heldAttributes, children }: VirtualRowProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(() => eager || initiallyShown || typeof IntersectionObserver === "undefined");
  const live = shown || eager;
  const requested = useRef(shown);
  const liveRef = useRef(live);
  liveRef.current = live;
  const eagerRef = useRef(eager);
  eagerRef.current = eager;
  // #7337: a row the scroller holds keeps its box in the commit that draws it.
  // Picking a bot draws its row at once, so its box changed in that commit and
  // the browser's scroll anchoring read it as a row above the reader moving:
  // the list went back to its top. The row it holds now keeps the height it
  // had until the frame after that commit; the scroller takes it from there.
  const settled = useRef(live);
  const heldHeight = useRef<number | null>(null);
  // The height the row holds now, read as its box changes: the one it was drawn
  // at, or the last one a ResizeObserver measured for it.
  const holding = (element: HTMLDivElement | null): number | null => element?.getBoundingClientRect().height || null;
  if (!settled.current && live) heldHeight.current = holding(ref.current);
  useLayoutEffect(() => { settled.current = true; }, []);
  // The key a height is remembered by can change without the row moving (the
  // sidebar's density is part of it): the observers stay, only the key follows.
  // Re-observing every row on a density change queued one intersection and one
  // resize callback per row into the frame that opens the sidebar (#2791).
  const keyRef = useRef(rowKey);
  keyRef.current = rowKey;
  // An eager row keeps its content once it stops being eager (a tail row
  // that newer rows pushed up is still on screen); the scroller drops it later.
  useLayoutEffect(() => {
    if (!eager) return;
    requested.current = true;
    setShown(true);
  }, [eager]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const watcher = watcherFor(element.parentElement?.closest(`[${VIRTUAL_ROOT_ATTRIBUTE}]`) ?? null);
    if (!watcher) return;
    let cancelIdle: (() => void) | undefined;
    const stopIdle = () => {
      cancelIdle?.();
      cancelIdle = undefined;
    };
    const mountAhead = () => {
      if (cancelIdle || requested.current) return;
      cancelIdle = watcher.mountWhenIdle(() => {
        cancelIdle = undefined;
        requested.current = true;
        setShown(true);
      });
    };
    watcher.listeners.set(element, ({ isIntersecting, boundingClientRect }, zone) => {
      if (zone === "visible") {
        if (isIntersecting && (!liveRef.current || !requested.current)) {
          stopIdle();
          requested.current = true;
          setShown(true);
        }
        return;
      }
      const hasBox = hasRowBox(boundingClientRect);
      if (liveRef.current && hasBox) rememberRowHeight(keyRef.current, boundingClientRect.height);
      if (zone === "near") {
        if (isIntersecting) mountAhead();
        else stopIdle();
      } else if (!isIntersecting && !eagerRef.current && hasBox) {
        stopIdle();
        if (requested.current) {
          requested.current = false;
          setShown(false);
        }
      }
    });
    watcher.near.observe(element);
    watcher.far.observe(element);
    watcher.visible.observe(element);
    const sizes = sizeWatcher();
    liveHeights.set(element, (size) => {
      if (liveRef.current && hasRowBox(size)) rememberRowHeight(keyRef.current, size.height);
    });
    sizes?.observe(element);
    return () => {
      stopIdle();
      sizes?.unobserve(element);
      liveHeights.delete(element);
      watcher.listeners.delete(element);
      watcher.near.unobserve(element);
      watcher.far.unobserve(element);
      watcher.visible.unobserve(element);
    };
  }, []);
  const held = live && settled.current ? undefined : heldHeight.current ?? rememberedRowHeight(rowKey) ?? estimate;
  return (
    <div
      ref={ref}
      className={className}
      data-virtual-row={live ? "live" : "held"}
      style={held === undefined ? style : { ...style, display: "block", height: held }}
      {...(live ? undefined : heldAttributes)}
    >
      {live ? children : null}
    </div>
  );
}
