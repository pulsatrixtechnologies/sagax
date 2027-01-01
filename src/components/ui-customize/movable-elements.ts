// The elements the Customize mode can set, read from the page (#11443).
// A wrapper (UiMovable, UiMovableBlock, ComposerMovable, or a node the app
// already draws) wears the element's two ids and, in the mode, `data-ui-edit`.
// It draws nothing of its own: the app keeps the exact layout it had before
// the mode opened. What the bar needs to know about the element is kept here,
// beside its node.
import { isHideable } from "@/lib/ui-layout/registry";
import type { ZoneId } from "@/lib/ui-layout/types";

export type MovableSpec = {
  zoneId: ZoneId;
  id: string;
  /** The element's name, as Settings lists it. */
  label: string;
  /** The ids the surface draws, in order: the moves step among them. */
  list?: readonly string[];
  /** The ids drawn in the same place as this one, when the surface draws its zone in several places. */
  slot?: readonly string[];
  allowHide?: boolean;
  /** An element with its own switch outside the zone's hidden list. */
  visibility?: { shown: boolean; toggle: () => void };
};

export const EDIT = "[data-ui-edit]";
const specs = new WeakMap<Element, MovableSpec>();

export const specOf = (node: Element | null | undefined): MovableSpec | undefined => (node ? specs.get(node) : undefined);
export const canMove = (spec: MovableSpec) => (spec.slot ?? spec.list)?.length !== 1;
export const canHide = (spec: MovableSpec) => Boolean(spec.visibility) || (spec.allowHide !== false && isHideable(spec.zoneId, spec.id));

/** Spread on the wrapper while the mode is open. */
export function editProps(active: boolean, spec: MovableSpec) {
  return active
    ? { "data-ui-edit": "", ref: (node: HTMLElement | null) => { if (node) specs.set(node, spec); } } as const
    : {};
}

const sizeOf = (node: Element) => {
  const { width, height } = node.getBoundingClientRect();
  return width * height;
};
const drawn = (node: Element) => sizeOf(node) > 0 && node.checkVisibility?.({ visibilityProperty: true }) !== false;

/** The boxes an element draws: its wrapper has none, or only holds the control. */
export function boxesOf(node: Element): HTMLElement[] {
  const children = [...node.children].filter((child): child is HTMLElement => child instanceof HTMLElement);
  if (getComputedStyle(node).display !== "contents") {
    // Squeezed to nothing, a box can still show what overflows it.
    if (!drawn(node)) return children.flatMap(boxesOf);
    // The span a row already drew around one control: the outline follows the control.
    const [only] = children;
    const inner = children.length === 1 && only!.matches("button, a, label, [role=button]") ? boxesOf(only!) : [];
    return inner.length === 1 ? inner : [node as HTMLElement];
  }
  return children.flatMap(boxesOf);
}

export function rectOf(node: Element): DOMRect | null {
  const rects = boxesOf(node).map((box) => box.getBoundingClientRect());
  if (!rects.length) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  return new DOMRect(left, top, Math.max(...rects.map((r) => r.right)) - left, Math.max(...rects.map((r) => r.bottom)) - top);
}

const within = (r: DOMRect | null, x: number, y: number) => r != null && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

/** The element under a point. A disabled control and one that lets the pointer
 * through never receive the event: what lies behind them does, so they are
 * found by their place in it. */
export function elementAt(target: Element | null, x: number, y: number): HTMLElement | null {
  const own = target?.closest<HTMLElement>(EDIT);
  const inside = target ? [...target.querySelectorAll<HTMLElement>(EDIT)]
    .map((node) => ({ node, rect: rectOf(node) }))
    .filter(({ rect }) => within(rect, x, y)) : [];
  inside.sort((a, b) => a.rect!.width * a.rect!.height - b.rect!.width * b.rect!.height);
  return inside[0]?.node ?? own ?? null;
}

/** The node an element is drawn at, the nearest to `from` when it is drawn many times (the tools of each message). */
export function nodeOf(zoneId: ZoneId, id: string, from?: DOMRect | null): HTMLElement | null {
  const nodes = [...document.querySelectorAll<HTMLElement>(EDIT)]
    .filter((node) => { const spec = specs.get(node); return spec?.zoneId === zoneId && spec.id === id; });
  if (nodes.length < 2) return nodes[0] ?? null;
  const far = (node: HTMLElement) => {
    const r = rectOf(node);
    if (!r) return Infinity;
    if (!from) return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth ? 0 : 1e6;
    return Math.hypot(r.left - from.left, r.top - from.top);
  };
  return nodes.map((node) => ({ node, at: far(node) })).reduce((best, next) => (next.at < best.at ? next : best)).node;
}

/** The ids of a zone drawn on the page, in its order. */
export function drawnIds(zoneId: ZoneId): string[] {
  const ids = [...document.querySelectorAll(EDIT)]
    .filter((node) => specs.get(node)?.zoneId === zoneId && boxesOf(node).length > 0)
    .map((node) => specs.get(node)!.id);
  return [...new Set(ids)];
}

/** What the page has a place for and does not draw now: a control folded in a
 * menu at this width, a section with nothing in it. Their panel is open. */
export function undrawn(drawnBoxes: ReadonlyMap<Element, HTMLElement[]>): MovableSpec[] {
  const found = new Map<string, MovableSpec | null>();
  for (const [node, boxes] of drawnBoxes) {
    const spec = specs.get(node);
    if (!spec || node.closest("[data-ui-customize-chrome]")) continue;
    const key = `${spec.zoneId}:${spec.id}`;
    if (boxes.length) found.set(key, null);
    else if (!found.has(key)) {
      let around = node.parentElement;
      while (around && getComputedStyle(around).display === "contents") around = around.parentElement;
      if (around?.checkVisibility?.({ visibilityProperty: true }) !== false) found.set(key, spec);
    }
  }
  const list = [...found.values()].filter((spec): spec is MovableSpec => spec !== null);
  // What was opened over the page (a panel, the Inbox) comes last in it, and first here.
  const zones = [...new Set(list.map((spec) => spec.zoneId))].reverse();
  return zones.flatMap((zoneId) => list.filter((spec) => spec.zoneId === zoneId));
}

/** The node the gesture that opened the mode landed on. */
let pointed: HTMLElement | null = null;
export const pointAt = (node: HTMLElement | null) => { pointed = node; };
export const pointedNode = () => pointed;
