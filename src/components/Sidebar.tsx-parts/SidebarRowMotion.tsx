// The sidebar's rows travel when the list changes (#11695): a new row fades in
// as the rows under it make room, a row that leaves folds under the ones that
// close over it, and a moved row slides to its new place. Transform, clip and
// opacity only: the list is laid out once, in its final order, and each row is
// drawn from where the eye left it.
//
// A class, for getSnapshotBeforeUpdate: it reads the rows as they show (mid
// travel included) just before React changes them, and only when the order did.
import { Component, createRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { EASE, MOTION_MS, prefersReducedMotion } from "@/lib/motion";

/** On a row's wrapper: its id in the list. */
export const ROW_MOTION_ATTR = "data-row-motion";
/** On a section: it travels whole, its rows only by what they move inside it. */
export const SECTION_MOTION_ATTR = "data-sidebar-section-id";

type Place = { top: number; left: number; height: number };
type Leaving = { copy: HTMLElement; top: number; left: number; width: number; height: number };
type Snapshot = { rows: Map<string, Place>; sections: Map<string, Place>; leaving: Leaving[]; scroller: { top: number; scrolled: boolean } };

/** Past this many rows coming or going at once the list is another list (a
 * first load, another account), which appears in place. */
const MOST_AT_ONCE = 8;

/** Whether the change is the same list with a few rows different. */
export function listTravels(before: readonly string[], after: readonly string[]): boolean {
  const was = new Set(before);
  const is = new Set(after);
  const kept = after.filter((id) => was.has(id)).length;
  return kept > 0 && is.size - kept <= MOST_AT_ONCE && was.size - kept <= MOST_AT_ONCE;
}

const place = (node: Element): Place => {
  const box = node.getBoundingClientRect();
  return { top: box.top, left: box.left, height: box.height };
};

function places(root: HTMLElement, attribute: string): Map<string, Place> {
  return new Map([...root.querySelectorAll(`[${attribute}]`)].map((node) => [node.getAttribute(attribute)!, place(node)]));
}

function scrollerOf(root: HTMLElement): { top: number; scrolled: boolean } {
  for (let node = root.parentElement; node; node = node.parentElement) {
    if (node.scrollTop > 0) return { top: node.getBoundingClientRect().top, scrolled: true };
  }
  return { top: 0, scrolled: false };
}

/** A picture of a row: what a canvas shows is not in its clone. */
function pictureOf(row: HTMLElement): HTMLElement {
  const copy = row.cloneNode(true) as HTMLElement;
  const drawn = row.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((canvas, index) => {
    const source = drawn[index];
    if (source?.width && source.height) canvas.getContext("2d")?.drawImage(source, 0, 0);
  });
  copy.removeAttribute(ROW_MOTION_ATTR);
  for (const node of [copy, ...copy.querySelectorAll("[id]")]) node.removeAttribute("id");
  return copy;
}

interface Props {
  className?: string;
  /** Every row drawn, in order. Filled by the children of the same render. */
  order: readonly string[];
  /** What the list shows: a search, a folded section, a density. When it
   * changes the list is drawn in place. */
  scene: string;
  children: ReactNode;
}

export class SidebarRowMotion extends Component<Props> {
  private root = createRef<HTMLDivElement>();
  private ghosts = createRef<HTMLDivElement>();
  private running: Animation[] = [];

  override getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
    const root = this.root.current;
    const { order, scene } = this.props;
    if (previous.scene !== scene) {
      this.stop();
      this.clearPictures();
      return null;
    }
    if (!root || order.length === previous.order.length && order.every((id, index) => id === previous.order[index])) return null;
    const travels = typeof root.animate === "function" && !prefersReducedMotion() && listTravels(previous.order, order);
    if (!travels) {
      this.stop();
      return null;
    }
    const kept = new Set(order);
    const home = root.getBoundingClientRect();
    const leaving: Leaving[] = [];
    for (const row of root.querySelectorAll<HTMLElement>(`[${ROW_MOTION_ATTR}]`)) {
      if (kept.has(row.getAttribute(ROW_MOTION_ATTR)!)) continue;
      const box = row.getBoundingClientRect();
      leaving.push({ copy: pictureOf(row), top: box.top - home.top, left: box.left - home.left, width: box.width, height: box.height });
    }
    return { rows: places(root, ROW_MOTION_ATTR), sections: places(root, SECTION_MOTION_ATTR), leaving, scroller: scrollerOf(root) };
  }

  override componentDidUpdate(_props: Props, _state: unknown, before: Snapshot | null): void {
    const root = this.root.current;
    if (!root || !before) return;
    this.stop();
    const home = root.getBoundingClientRect();
    const rows = [...root.querySelectorAll<HTMLElement>(`[${ROW_MOTION_ATTR}]`)].map((node) => ({ node, id: node.getAttribute(ROW_MOTION_ATTR)!, now: place(node) }));
    const sections = [...root.querySelectorAll<HTMLElement>(`[${SECTION_MOTION_ATTR}]`)].map((node) => ({ node, id: node.getAttribute(SECTION_MOTION_ATTR)!, now: place(node) }));
    const entering = rows.filter(({ id }) => !before.rows.has(id));
    // A change above the part on screen: the scroller holds what the person
    // reads in place (scroll anchoring), so nothing there has moved.
    if (before.scroller.scrolled && [...entering.map(({ now }) => now.top), ...before.leaving.map(({ top }) => top + home.top)].some((top) => top < before.scroller.top)) return;

    const timing = { duration: MOTION_MS.enter, easing: EASE.outQuint };
    const shift = new Map<Element, number>();
    for (const { node, id, now } of sections) {
      const was = before.sections.get(id);
      const moved = was ? was.top - now.top : 0;
      shift.set(node, moved);
      if (moved) this.play(node, [{ transform: `translateY(${moved}px)` }, { transform: "translateY(0px)" }], timing);
    }
    // Only a reorder crosses other names. An insertion or removal just
    // shifts neighbours together and keeps the sidebar surface visible.
    const reordering = !entering.length && !before.leaving.length;
    for (const { node, id, now } of rows) {
      const was = before.rows.get(id);
      const section = shift.get(node.closest(`[${SECTION_MOTION_ATTR}]`)!) ?? 0;
      if (!was) {
        this.play(node, [{ clipPath: `inset(0 0 ${now.height}px 0)` }, { clipPath: "inset(0 0 0px 0)" }], timing);
        this.play(node, [{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.ui, easing: EASE.standard });
        continue;
      }
      const moved = was.top - now.top - section;
      if (Math.abs(moved) < 0.5 || Math.max(was.top, now.top) < -now.height || Math.min(was.top, now.top) > window.innerHeight) continue;
      const ground = reordering ? { backgroundColor: "var(--sidebar-row-ground, var(--color-sidebar))", zIndex: Math.ceil(Math.abs(moved)) } : {};
      this.play(node, [{ ...ground, transform: `translateY(${moved}px)` }, { ...ground, transform: "translateY(0px)" }], timing);
    }
    for (const { copy, top, left, width, height } of before.leaving) {
      Object.assign(copy.style, { position: "absolute", top: `${top}px`, left: `${left}px`, width: `${width}px`, height: `${height}px`, margin: "0" });
      this.ghosts.current?.append(copy);
      const fold = copy.animate([{ clipPath: "inset(0 0 0px 0)", opacity: 1 }, { clipPath: `inset(0 0 ${height}px 0)`, opacity: 0 }], timing);
      document.addEventListener("input", this.onSearch, true);
      const gone = () => {
        copy.remove();
        if (!this.ghosts.current?.childElementCount) document.removeEventListener("input", this.onSearch, true);
      };
      fold.onfinish = gone;
      fold.oncancel = gone;
    }
  }

  // Search lives in the command palette. Typing there need not change
  // the sidebar's order or cause a render before the fold finishes.
  private onSearch = (event: Event): void => {
    if (event.target instanceof HTMLInputElement && event.target.closest("[data-command-palette]")) this.clearPictures();
  };

  private clearPictures(): void {
    document.removeEventListener("input", this.onSearch, true);
    this.ghosts.current?.replaceChildren();
  }

  override componentWillUnmount(): void {
    this.clearPictures();
    this.stop();
  }

  private play(node: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions): void {
    this.running.push(node.animate(frames, timing));
  }

  private stop(): void {
    for (const animation of this.running) animation.cancel();
    this.running = [];
  }

  override render(): ReactNode {
    return (
      <div ref={this.root} className={cn("relative", this.props.className)}>
        {this.props.children}
        {/* the rows on their way out: pictures only, never React's own nodes */}
        <div ref={this.ghosts} inert aria-hidden="true" data-row-motion-leaving="" className="pointer-events-none absolute inset-0 empty:hidden" />
      </div>
    );
  }
}
