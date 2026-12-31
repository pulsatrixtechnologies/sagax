// While the Customize mode is open, each element is one stop of the keyboard:
// the box it draws. What it holds (the buttons of a card, a field) waits until
// the person leaves. Attributes only, given back on the way out: they change
// no size. `data-ui-target` carries the outline (styles.css).
import { boxesOf, EDIT, specOf } from "./movable-elements";

const FOCUSABLE = "a[href], button, input, select, textarea, summary, iframe, audio, video, [tabindex], [contenteditable]";
type Kept = { value: string | null; set: string | null };
type Name = "tabindex" | "aria-label" | "role";

export class EditStops {
  private kept = new Map<HTMLElement, Partial<Record<Name, Kept>>>();
  private targets = new Set<HTMLElement>();
  private stops = new Map<Element, HTMLElement>();
  private observer: MutationObserver;
  private frame = 0;

  constructor(private changed: () => void) {
    this.observer = new MutationObserver((records) => this.read(records));
    this.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["tabindex", "disabled", "hidden", "data-ui-edit"] });
    this.pass();
    // What the page draws after this one in the tree is known a moment later.
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.pass(); });
  }

  /** The app changed an attribute itself: that is the value to give back. */
  private read(records: MutationRecord[]) {
    let dirty = false;
    for (const { type, target, addedNodes, removedNodes } of records) {
      if (type === "attributes") {
        const own = this.kept.get(target as HTMLElement)?.tabindex;
        if (own) own.value = (target as HTMLElement).getAttribute("tabindex");
      }
      const near = (node: Node) => node instanceof Element && (node.closest(EDIT) || node.querySelector(EDIT));
      dirty ||= Boolean(near(target) && (type === "attributes" || (target as Element).closest(EDIT))) || [...addedNodes].some(near) || (removedNodes.length > 0 && [...this.targets].some((node) => !node.isConnected));
    }
    if (dirty && !this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.pass(); });
  }

  private put(node: HTMLElement, name: Name, set: string | null) {
    const now = node.getAttribute(name);
    if (now === set) return;
    const kept = this.kept.get(node) ?? {};
    kept[name] = { value: kept[name] ? kept[name].value : now, set };
    this.kept.set(node, kept);
    if (set === null) node.removeAttribute(name);
    else node.setAttribute(name, set);
  }

  private clear(box: HTMLElement) {
    box.removeAttribute("data-ui-target");
    box.removeAttribute("data-ui-target-tight");
  }

  private give(node: HTMLElement) {
    for (const [name, { value, set }] of Object.entries(this.kept.get(node) ?? {})) {
      if (node.getAttribute(name) !== set) continue;
      if (value === null) node.removeAttribute(name);
      else node.setAttribute(name, value);
    }
    this.kept.delete(node);
  }

  /** The stop of an element, after what the page just drew. */
  of(node: Element | null): HTMLElement | undefined {
    if (!node) return undefined;
    if (!this.stops.get(node)?.isConnected) this.pass();
    return this.stops.get(node);
  }

  pass() {
    // A change of the app's own that is still waiting to be read.
    this.read(this.observer.takeRecords());
    const targets = new Set<HTMLElement>();
    const stops = new Map<Element, HTMLElement>();
    const taken = new Set<HTMLElement>();
    // The innermost first: a block that is only the box of one element inside leaves it the stop.
    for (const node of [...document.querySelectorAll<HTMLElement>(EDIT)].reverse()) {
      const boxes = boxesOf(node);
      boxes.forEach((box) => targets.add(box));
      const box = boxes[0];
      // A disabled control takes no focus: its icon or its words do.
      const stop = box?.matches(":disabled") ? box.querySelector<HTMLElement>("svg, span") ?? box : box;
      if (!stop || taken.has(stop)) continue;
      taken.add(stop);
      stops.set(node, stop);
    }
    for (const [node, stop] of stops) {
      if (stop.tabIndex !== 0 || !stop.hasAttribute("tabindex")) this.put(stop, "tabindex", "0");
      if (!stop.matches("a, button, input, select, textarea, [role]")) {
        this.put(stop, "role", "group");
        if (!stop.hasAttribute("aria-label")) this.put(stop, "aria-label", specOf(node)?.label ?? null);
      }
      for (const inner of node.querySelectorAll<HTMLElement>(FOCUSABLE)) {
        if (!taken.has(inner)) this.put(inner, "tabindex", "-1");
      }
    }
    for (const old of this.targets) if (!targets.has(old)) this.clear(old);
    for (const box of targets) if (!box.hasAttribute("data-ui-target")) {
      box.setAttribute("data-ui-target", "");
      box.toggleAttribute("data-ui-target-tight", parseFloat(getComputedStyle(box).paddingInlineStart) < 3 && !box.matches("button, img, svg"));
    }
    for (const node of this.kept.keys()) if (!node.isConnected || !node.closest(EDIT)) this.give(node);
    this.targets = targets;
    this.stops = stops;
    this.observer.takeRecords();
    this.changed();
  }

  /** The solid outline stands on one element at most. */
  mark(node: Element | null, state: "selected" | "dragging") {
    const boxes = new Set<Element>(node ? boxesOf(node) : []);
    for (const box of this.targets) {
      const value = boxes.has(box) ? state : "";
      if (box.getAttribute("data-ui-target") !== value) box.setAttribute("data-ui-target", value);
    }
  }

  close() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    for (const node of this.kept.keys()) this.give(node);
    for (const box of this.targets) this.clear(box);
  }
}
