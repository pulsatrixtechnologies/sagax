import { startTransition, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";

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

/** The share of its pane a list's drawn tail must cover in the first frame. */
export const EAGER_TAIL_PANES = 1.5;

/** Pure: how many trailing rows render at once next, when the last `count`
 * drew `drawn` pixels of the `fill` the pane needs. Scaled from what those
 * rows measured, a few rows at least and four times as many at most, so a
 * tail of rows that draw nothing (hidden steps) still converges in a few
 * passes; never more than the list holds. */
export function widerEagerTail(count: number, drawn: number, fill: number, total: number): number {
  const scaled = drawn > 0 ? Math.ceil((count * fill) / drawn) + 1 : count * 4;
  return Math.min(total, Math.max(count + 4, Math.min(scaled, Math.max(count, 2) * 4)));
}

/** The pixels of drawn rows that end the scroller's content: from the lowest
 * row still held to the end. Null when no row is held. */
function drawnTailHeight(scroller: HTMLElement): number | null {
  const held = scroller.querySelectorAll<HTMLElement>('[data-virtual-row="held"]');
  const lowest = held[held.length - 1];
  if (!lowest) return null;
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  return scroller.scrollHeight - (lowest.getBoundingClientRect().bottom - origin);
}

/** The first index of a list that renders at once (#8325). `estimatedFrom`
 * (eagerTailStart) counts rows at their remembered or estimated height, and
 * a row that draws nothing or a short one counts as much as a tall one: the
 * first frame of a switch then drew a few rows over a pane of placeholders,
 * and the pane filled and shifted row by row after it. So the tail is
 * measured once the list is laid out, before the frame is painted, and
 * widened until its drawn rows cover the pane and a half. One measure per
 * list (`listKey`): rows drawn stay drawn, and new ones join at the end. A
 * pane that is not laid out (no box) keeps the estimate. */
export function useFilledEagerTail(listKey: string, total: number, estimatedFrom: number, paneRef: RefObject<HTMLElement | null> | undefined): number {
  const [tail, setTail] = useState({ key: listKey, count: 0 });
  const from = Math.max(0, Math.min(estimatedFrom, total - (tail.key === listKey ? tail.count : 0)));
  const filled = useRef<string | null>(null);
  useLayoutEffect(() => {
    const pane = paneRef?.current;
    if (!pane || !total || filled.current === listKey) return;
    const fill = pane.clientHeight * EAGER_TAIL_PANES;
    if (!fill) return;
    const drawn = from > 0 ? drawnTailHeight(pane) : null;
    if (drawn === null || drawn >= fill) {
      filled.current = listKey;
      return;
    }
    setTail({ key: listKey, count: widerEagerTail(total - from, drawn, fill, total) });
  }, [listKey, total, from, paneRef]);
  return from;
}

/** The frame a commit belongs to: the same value until the page is drawn
 * again. Null where the document has no timeline. */
function frameTime(): number | null {
  const time = typeof document === "undefined" ? null : document.timeline?.currentTime;
  return typeof time === "number" ? time : null;
}

type WatchZone = "near" | "far" | "visible";
type Listener = (entry: Pick<IntersectionObserverEntry, "isIntersecting" | "boundingClientRect">, which: WatchZone) => void;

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

/** Rows a jump drew before it goes there: still far from the pane, they stay drawn. */
const aheadRows = new WeakSet<Element>();

/** Keeps one row drawn at its own size, on screen or not, until letRowsRest gives `marked` back. */
export function keepRowDrawn(row: HTMLElement, marked: Set<HTMLElement>): void {
  marked.add(row);
  aheadRows.add(row);
  row.style.contentVisibility = "visible";
}

/** Draws the rows of `scroller` between two places of its content before it goes there, so a
 * jump never shows their empty boxes: a held row renders, and the browser lays out a row it
 * skips off screen. `marked` keeps the rows to give back (letRowsRest). True once they are
 * all drawn at their own size, some frames later. */
export function drawRowsAhead(scroller: Element, from: number, to: number, marked: Set<HTMLElement>): boolean {
  const zoom = scroller.currentCSSZoom ?? 1;
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop * zoom;
  const near = [...scroller.querySelectorAll<HTMLElement>(`[data-virtual-row], .transcript-row`)]
    .map((row) => ({ row, box: row.getBoundingClientRect() }))
    .filter(({ box }) => hasRowBox(box) && box.bottom - origin > from * zoom && box.top - origin < to * zoom);
  let drawn = true;
  for (const { row, box } of near) {
    if (!marked.has(row)) {
      keepRowDrawn(row, marked);
      drawn = false;
    }
    // a row just rendered keeps its placeholder's height until the next frame
    if (row.dataset.virtualRow === "held" || row.style.height) drawn = false;
    if (row.dataset.virtualRow === "held") watchers.get(scroller)?.listeners.get(row)?.({ isIntersecting: true, boundingClientRect: box }, "visible");
  }
  return drawn;
}

export function letRowsRest(marked: Set<HTMLElement>): void {
  for (const row of marked) {
    aheadRows.delete(row);
    row.style.contentVisibility = "";
  }
  marked.clear();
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
  // #7337: a row drawn in the commit that picks it (the picked bot's row
  // becomes eager) would change its box in that same commit, and a row above
  // the reader changing size is what lifts the list to its top. The last
  // committed placeholder is kept through that commit and released the next
  // frame, so nothing above the reader moves when a bot is picked. Reading
  // layout during render would force a reflow and could pick up another box.
  const placeholder = live ? undefined : rememberedRowHeight(rowKey) ?? estimate;
  const [heldHeight, setHeldHeight] = useState(placeholder);
  // #8325: a placeholder committed and drawn over before the page was painted
  // (the tail a list widens in the commit that mounts it) was never on
  // screen: there is no box to keep, and the row takes its own at once, for
  // good. `heldFrame` is the frame the row came to be held in.
  const heldFrame = useRef<number | null>(null);
  const unseen = placeholder === undefined && heldHeight !== undefined && heldFrame.current !== null && heldFrame.current === frameTime();
  useLayoutEffect(() => {
    if (placeholder !== undefined) {
      if (heldHeight !== placeholder) setHeldHeight(placeholder);
    } else if (heldHeight !== undefined) {
      if (unseen) {
        setHeldHeight(undefined);
        return;
      }
      const frame = requestAnimationFrame(() => setHeldHeight(undefined));
      return () => cancelAnimationFrame(frame);
    }
  }, [placeholder, heldHeight, unseen]);
  useLayoutEffect(() => {
    heldFrame.current = live ? null : frameTime();
  }, [live]);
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
      } else if (!isIntersecting && !eagerRef.current && hasBox && !aheadRows.has(element)) {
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
  // A row that leaves the drawn tail (`contents`) gets its first box, which the
  // browser would leave undrawn at a small estimate for a few frames: the thread
  // got shorter and a reader above the end was pulled up (#10866). Drawn for
  // the time the browser needs to remember the real size, it never shrinks.
  const boxless = className === "contents";
  const wasBoxless = useRef(boxless);
  useLayoutEffect(() => {
    const left = wasBoxless.current && !boxless;
    wasBoxless.current = boxless;
    const element = ref.current;
    if (!left || !element) return;
    element.style.contentVisibility = "visible";
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => { element.style.contentVisibility = ""; });
    });
    return () => {
      cancelAnimationFrame(frame);
      element.style.contentVisibility = "";
    };
  }, [boxless]);
  const held = placeholder ?? (unseen ? undefined : heldHeight);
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
