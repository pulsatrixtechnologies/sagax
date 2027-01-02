// The app's one tooltip (#11696). Every control that carries a `title` gets
// it: one layer, installed once at the page's start (main.tsx), reads the
// title of what the pointer rests on or the keyboard focuses and draws it in
// one element of its own. No component opts in, none holds a listener.
//
// - After 300 ms on a control, at once from one control to the next while a
//   tooltip shows or left less than 200 ms ago. A pointer crossing the window
//   costs a timer per control: layout is read only when a tooltip is due.
// - The browser's own tooltip never shows with it: the title is taken from
//   the control when ours is due, until the pointer leaves (tip-title.ts).
// - Nothing over a control with a card or an open menu of its own, nothing
//   for a title that repeats words shown in full, nothing under a finger.
// - It sits in the top layer, so over any dialog, menu or popover, takes no
//   pointer and is hidden from screen readers, which hear the control itself.
import { tooltips } from "./tooltip-preference";
import { titleWithKeys } from "./keyboard-shortcuts";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice } from "./interface-layout";
import { tipChordFor } from "./layout-chords";
import { EASE, MOTION_MS, prefersReducedMotion } from "./motion";
import { placeAnchored } from "./anchored-placement";
import { pageZoom, placeBeside } from "./popover-placement";
import { holdTitle, releaseTitle, repeatsVisibleText, TITLE_ATTRIBUTES, type HeldTitle } from "./tip-title";

/** How long the pointer or the focus rests before the first tooltip. */
export const TIP_DELAY_MS = 300;
/** A tooltip that left less than this long ago: the next one shows at once. */
export const TIP_WARM_MS = 200;
/** A focus this soon after Tab or an arrow key was moved by the keyboard. */
const KEY_FOCUS_MS = 200;
/** The scroll that brings a focused control into view is not the person's. */
const FOCUS_SCROLL_MS = 400;
const GAP = 6;
const EDGE = 8;
const MAX_WIDTH = 320;
/** From this width on, the tooltip sits by the pointer, not at the middle. */
const WIDE_CONTROL = 320;
/** From this height on, a control's edge is too far from the pointer. */
const TALL_CONTROL = 120;
/** Less than this over and under a control: it fills the window. */
const LEAST_ROOM = 48;
const TRAVEL_PX = 2;

const MENUS = '[role="menu"], [role="listbox"]';
/** The left column's rows and its rail of icons, one under the other: their
 * tooltips go beside the column, never over the next row. */
const COLUMN_ROWS = "[data-sidebar] [data-virtual-root], [data-icon-rail] nav";
const COLUMNS = "[data-sidebar], [data-icon-rail]";
const OPEN_TRIGGER = '[aria-haspopup][aria-expanded="true"]';
/** Frames whose title is their name; the page inside answers the pointer. */
const FRAMES = /^(IFRAME|EMBED|OBJECT)$/;
const MOVE_KEYS = /^(Tab|Arrow|Home$|End$)/;
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"]);

type Source = "pointer" | "focus";
interface Hovered { element: HTMLElement | SVGElement; target: Element; x: number; y: number; held: HeldTitle | null; dismissed: boolean }

const isElement = (target: EventTarget | null): target is HTMLElement | SVGElement => target instanceof HTMLElement || target instanceof SVGElement;

/** The control a title belongs to, or null. */
function titled(target: Element): HTMLElement | SVGElement | null {
  const control = target.closest<HTMLElement | SVGElement>("[title]");
  return control && !FRAMES.test(control.tagName) ? control : null;
}

/** The element that draws it, out of every component's way at the end of the page. */
function createTip(doc: Document) {
  const node = doc.createElement("div");
  node.className = "app-tip popover-surface menu-surface";
  node.dataset.appTip = "";
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("popover", "manual");
  const text = doc.createElement("span");
  text.dir = "auto";
  const keys = doc.createElement("kbd");
  node.append(text, keys);
  return { node, text, keys };
}

export function installTipLayer(doc: Document = document): () => void {
  const win = doc.defaultView!;
  const tip = createTip(doc);
  let hovered: Hovered | null = null;
  let shown: { element: Element; source: Source; since: number } | null = null;
  let pending: { element: Element; source: Source; cancel: () => void } | null = null;
  let hiddenAt = Number.NEGATIVE_INFINITY;
  let keyMovedAt = Number.NEGATIVE_INFINITY;
  let motion: Animation | null = null;
  const now = () => win.performance.now();

  const titleOf = (element: Element) => (hovered?.element === element && hovered.held ? hovered.held.title : element.getAttribute("title") ?? "");

  // ---- the title, taken and given back ----

  const observer = new win.MutationObserver((records) => changed(records));
  // A title can arrive after pointerover. Watch just the resting target
  // and its ancestors, including a control whose title was removed.
  const awaitTitle = (current: Hovered) => {
    const element = titled(current.target);
    if (element?.getAttribute("title")?.trim()) {
      current.element = element;
      arm(element, "pointer");
    }
    watch();
  };
  const watch = () => {
    observer.disconnect();
    if (hovered && !hovered.held && !hovered.dismissed) {
      for (let node: Element | null = hovered.target; node; node = node.parentElement) {
        observer.observe(node, { attributes: true, attributeFilter: ["title"] });
      }
    }
    for (const element of new Set([hovered?.held ? hovered.element : null, shown?.element])) {
      if (element) observer.observe(element, { attributes: true, attributeFilter: TITLE_ATTRIBUTES });
    }
  };
  /** Our own writes, kept out of the observer; the app's, pending, are heard first. */
  const write = (run: () => void) => {
    const waiting = observer.takeRecords();
    if (waiting.length) changed(waiting);
    run();
    observer.takeRecords();
  };
  const take = () => {
    const current = hovered;
    if (!current || current.held || !current.element.getAttribute("title")) return;
    write(() => { current.held = holdTitle(current.element); });
    watch();
  };
  const giveBack = () => {
    const current = hovered;
    if (!current?.held) return;
    write(() => { if (current.held) releaseTitle(current.element, current.held); });
    current.held = null;
  };
  /** The app rewrote a control that is held or shown: a button whose title
   * says what it does now, a control that lost its title. */
  function changed(records: MutationRecord[]) {
    const current = hovered;
    const held = current?.held;
    const mine = held ? records.filter((record) => record.target === current.element) : [];
    if (current && held && mine.length) {
      const wrote = (name: string) => mine.some((record) => record.attributeName === name);
      const title = wrote("title") ? current.element.getAttribute("title") : held.title;
      if (held.standIn && wrote(held.standIn)) held.standIn = null;
      releaseTitle(current.element, held, title);
      current.held = title ? holdTitle(current.element, title) : null;
      observer.takeRecords();
      if (!title && !current.dismissed) awaitTitle(current);
    } else if (current && !held && !current.dismissed && records.some((record) => record.attributeName === "title")) {
      drop("pointer");
      awaitTitle(current);
    }
    if (shown && records.some((record) => record.target === shown?.element)) {
      const title = titleOf(shown.element);
      if (title.trim()) draw(shown.element, title, shown.source);
      else hide();
    }
    watch();
  }

  // ---- the tooltip ----

  // a control that leaves the page, or its view, takes its tooltip along
  const gone = typeof win.IntersectionObserver === "function"
    ? new win.IntersectionObserver((entries) => {
      const last = entries.at(-1);
      if (last && !last.isIntersecting && last.target === shown?.element) hide();
    })
    : null;

  const tallText = (element: Element) => element.textContent?.trim() && element.getBoundingClientRect().height > TALL_CONTROL;
  const resized = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(() => {
    if (shown?.source === "pointer" && tallText(shown.element)) hide();
  }) : null;

  const close = () => {
    motion?.cancel();
    motion = null;
    if (tip.node.matches(":popover-open")) tip.node.hidePopover();
    delete tip.node.dataset.open;
  };
  function hide() {
    if (!shown) return;
    shown = null;
    hiddenAt = now();
    gone?.disconnect();
    resized?.disconnect();
    watch();
    motion?.cancel();
    motion = null;
    if (prefersReducedMotion() || typeof tip.node.animate !== "function") { close(); return; }
    motion = tip.node.animate({ opacity: [1, 0] }, { duration: MOTION_MS.instant, easing: EASE.exit, fill: "forwards" });
    motion.onfinish = close;
  }

  /** What the tooltip hangs from: the control's line under the pointer, or the
   * pointer itself over a control too wide or too tall for it. */
  const anchorOf = (element: Element, source: Source, height: number): DOMRect => {
    const at = source === "pointer" ? hovered : null;
    const boxes = [...element.getClientRects()];
    const box = boxes.find((line) => at && at.x >= line.left && at.x <= line.right && at.y >= line.top && at.y <= line.bottom) ?? boxes[0] ?? element.getBoundingClientRect();
    // The note and model below the draft also need to clear its text.
    const composer = element.closest("[data-composer-box]")
      ?? element.closest("[data-composer-under-row]")?.closest("[data-composer-dock]")?.querySelector("[data-composer-box]");
    if (composer) {
      const outer = composer.getBoundingClientRect();
      return new win.DOMRect(box.left, outer.top, box.width, Math.max(outer.bottom, box.bottom) - outer.top);
    }
    if (element.querySelector("img")) return box;
    // a long text is cut short beside its control before it ever covers it
    const needs = Math.min(height, LEAST_ROOM) + GAP + EDGE;
    const cramped = box.top < needs && win.innerHeight - box.bottom < needs;
    if (at && (cramped || box.height > TALL_CONTROL)) return new win.DOMRect(at.x, at.y - 8, 0, 24);
    if (at && box.width > WIDE_CONTROL) return new win.DOMRect(at.x, box.top, 0, box.height);
    return box;
  };

  /** False when the only place left is over someone else's open menu. */
  function place(element: Element, source: Source): "top" | "bottom" | "beside" | null {
    const { node } = tip;
    const zoom = pageZoom(node);
    const view = { width: win.innerWidth, height: win.innerHeight };
    node.style.maxWidth = `${Math.floor(Math.min(MAX_WIDTH, (view.width - 2 * EDGE) / zoom))}px`;
    node.style.maxHeight = "";
    // rounded up, so a fraction of a pixel never wraps the last word
    const size = { width: Math.ceil(node.getBoundingClientRect().width), height: Math.ceil(node.getBoundingClientRect().height) };
    const anchor = anchorOf(element, source, size.height);
    // A popover over a native view hides the entire live picture.
    const live = [...doc.querySelectorAll("[data-native-view-host]")].map(host => host.getBoundingClientRect());
    const list = element.closest(MENUS);
    const column = list ?? (element.closest(COLUMN_ROWS) ? element.closest(COLUMNS) : null);
    let spot: { left: number; top: number; side: "top" | "bottom" | "beside" } | null = null;
    if (column) {
      const across = column.getBoundingClientRect();
      const top = anchor.top + (anchor.height - size.height) / 2;
      const beside = placeBeside({ left: across.left, right: across.right, top, bottom: top + size.height }, size, view, { rtl: getComputedStyle(element).direction === "rtl", gap: GAP, margin: EDGE });
      if (beside) spot = { ...beside, side: "beside" };
    }
    if (!spot) {
      const hung = placeAnchored({ anchor, size, viewport: view, align: "center", side: live.length ? "top" : "bottom", gap: GAP, margin: EDGE });
      spot = hung;
      if (size.height > hung.maxHeight) node.style.maxHeight = `${Math.floor(hung.maxHeight / zoom)}px`;
    }
    // A date must not cover the adjacent reply in a coding conversation.
    const pane = element.matches("[data-chat-bubble]") && element.closest("[data-coding-pane]");
    if (pane && [...pane.querySelectorAll("[data-chat-bubble]")].some((other) => {
      if (other === element) return false;
      const rect = other.getBoundingClientRect();
      return rect.left < spot.left + size.width && rect.right > spot.left && rect.top < spot.top + size.height && rect.bottom > spot.top;
    })) return null;
    const over = [...doc.querySelectorAll(MENUS)].some((menu) => {
      if (menu === list || menu.contains(element) || menu.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false) return false;
      const box = menu.getBoundingClientRect();
      return box.width > 0 && box.left < spot.left + size.width && box.right > spot.left && box.top < spot.top + size.height && box.bottom > spot.top;
    });
    if (over || live.some(rect => rect.width && rect.height && rect.left < spot.left + size.width
      && rect.right > spot.left && rect.top < spot.top + size.height && rect.bottom > spot.top)) return null;
    node.style.left = `${Math.round(spot.left) / zoom}px`;
    node.style.top = `${Math.round(spot.top) / zoom}px`;
    return spot.side;
  }

  function draw(element: Element, title: string, source: Source) {
    const { node, text, keys } = tip;
    const arriving = !shown && now() - hiddenAt >= TIP_WARM_MS;
    motion?.cancel();
    motion = null;
    const chord = tipChordFor(element.getAttribute("aria-keyshortcuts"));
    const told = chord && title.replace(/[\s+]/g, "").includes(chord.replace(/[\s+]/g, ""));
    const caps = INTERFACE_LAYOUTS[interfaceLayoutChoice.get()].tips === "caps";
    const split = caps ? titleWithKeys(title) : null;
    node.toggleAttribute("data-caps", caps);
    text.textContent = split?.words ?? title.trim();
    const parts = split?.keys ?? (chord && !told ? chord.split(" ") : []);
    if (caps) keys.replaceChildren(...parts.map((part) => Object.assign(doc.createElement("kbd"), { textContent: part })));
    else keys.textContent = parts.join(" ");
    keys.hidden = !keys.textContent;
    if (!node.isConnected) doc.body.append(node);
    // shown again for a new control: a dialog may have opened over it since
    if (shown?.element !== element && typeof node.showPopover === "function") {
      if (node.matches(":popover-open")) node.hidePopover();
      node.showPopover();
    }
    node.dataset.open = "";
    const side = place(element, source);
    if (!side) {
      shown = null;
      gone?.disconnect();
      resized?.disconnect();
      close();
      return;
    }
    if (shown?.element !== element) {
      gone?.disconnect();
      resized?.disconnect();
      gone?.observe(element);
      resized?.observe(element);
    }
    shown = { element, source, since: shown?.element === element ? shown.since : now() };
    if (!arriving || prefersReducedMotion() || typeof node.animate !== "function") return;
    const from = side === "beside" ? "none" : `translateY(${side === "bottom" ? -TRAVEL_PX : TRAVEL_PX}px)`;
    motion = node.animate({ opacity: [0, 1], transform: [from, "none"] }, { duration: MOTION_MS.micro, easing: EASE.outQuint });
  }

  /** The control, or what the pointer is on inside it, already answers. */
  const answersItself = (element: Element, target: Element) =>
    Boolean(target.closest("[data-own-card]") || target.closest(OPEN_TRIGGER)
      // a drawing with a <title> of its own, which the browser shows
      || target.closest("svg")?.querySelector(":scope > title, :hover > title"))
    || [...doc.querySelectorAll('[role="tooltip"]')].some((other) => other.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false)
    || !element.isConnected;

  /** What to say, and for which control: a name shown in full has nothing to
   * add, and leaves the tooltip to the button around it. */
  const wordsFor = (element: Element, source: Source): { element: Element; title: string } | null => {
    let title = titleOf(element);
    while (title.trim() && repeatsVisibleText(element, title)) {
      const around = source === "pointer" && element.parentElement ? titled(element.parentElement) : null;
      if (!around) return null;
      element = around;
      title = titleOf(around);
    }
    return title.trim() ? { element, title } : null;
  };

  const due = (element: Element, source: Source) => {
    pending = null;
    if (source === "pointer" && hovered?.dismissed) return take();
    const target = source === "pointer" ? hovered!.target : element;
    // a tall block of words (a message): whatever is drawn by the pointer lands on what is being read
    if (source === "pointer" && tallText(element)) { hide(); return; }
    const silent = tooltips.get() === "off" || answersItself(element, target);
    if (source === "pointer") take();
    const words = silent ? null : wordsFor(element, source);
    if (!words || (source === "pointer" && words.element !== element && tallText(words.element))) { hide(); return; }
    draw(words.element, words.title, source);
    watch();
  };
  const drop = (source?: Source) => {
    if (!pending || (source && pending.source !== source)) return;
    pending.cancel();
    pending = null;
  };
  const arm = (element: Element, source: Source) => {
    drop();
    // the next frame, not now: a pointer crossing five controls in a frame draws one tooltip
    const warm = shown !== null || now() - hiddenAt < TIP_WARM_MS;
    const id = warm ? win.requestAnimationFrame(() => due(element, source)) : win.setTimeout(() => due(element, source), TIP_DELAY_MS);
    pending = { element, source, cancel: () => (warm ? win.cancelAnimationFrame(id) : win.clearTimeout(id)) };
  };
  const leave = () => {
    drop("pointer");
    if (!hovered) return;
    giveBack();
    hovered = null;
    if (shown?.source === "pointer") hide();
    else watch();
  };
  /** The person acted: nothing more for this control until they come back to it. */
  const dismiss = () => {
    drop();
    if (hovered) {
      hovered.dismissed = true;
      take();
    }
    if (!shown) return;
    hide();
    hiddenAt = Number.NEGATIVE_INFINITY;
  };

  // ---- what the person does ----

  const onOver = (event: PointerEvent) => {
    if (event.pointerType === "touch" || event.pointerType === "pen" || !isElement(event.target)) { leave(); return; }
    const element = titled(event.target);
    // from a row onto a link with a card inside it: the card is next
    if (shown && event.target.closest("[data-own-card]")) hide();
    if (element && hovered?.element === element) {
      hovered.target = event.target;
      return;
    }
    leave();
    hovered = { element: element ?? event.target, target: event.target, x: event.clientX, y: event.clientY, held: null, dismissed: event.buttons !== 0 };
    if (!hovered.dismissed) awaitTitle(hovered);
  };
  /** Where the pointer rests, for a control too large to hang from: no layout read here. */
  const onMove = (event: PointerEvent) => {
    if (hovered) { hovered.x = event.clientX; hovered.y = event.clientY; }
  };
  /** A drag that ends over a control leaves no system tooltip there either. */
  const onUp = () => { if (hovered?.dismissed) take(); };
  const onOut = (event: PointerEvent) => { if (!event.relatedTarget) leave(); };
  const onFocus = (event: FocusEvent) => {
    const element = event.target;
    if (!isElement(element) || now() - keyMovedAt > KEY_FOCUS_MS) return;
    if (!titleOf(element).trim() || !element.matches(":focus-visible") || element.hasAttribute("data-pointer-focus")) return;
    arm(element, "focus");
  };
  const onBlur = () => {
    drop("focus");
    if (shown?.source === "focus") hide();
  };
  const onKey = (event: KeyboardEvent) => {
    if (MODIFIERS.has(event.key)) return;
    if (MOVE_KEYS.test(event.key)) {
      keyMovedAt = now();
      // the control the focus leaves hides its own, and the next one shows at once
      if (shown?.source === "focus") return;
    }
    dismiss();
  };
  const onScroll = (event: Event) => {
    const moved = pending?.element ?? shown?.element;
    if (!moved || !(event.target instanceof Node) || !event.target.contains(moved)) return;
    if (pending?.source === "focus") arm(pending.element, "focus");
    else if (shown?.source === "focus" && now() - shown.since < FOCUS_SCROLL_MS) place(shown.element, "focus");
    else if (pending?.source === "pointer" && hovered && !shown) {
      // A wheel can move dozens of titled rows under a stationary pointer.
      // Suppress the native title only on the row that stays there. Leaving
      // cancels the read of its accessible name along with the title swap.
      hovered.dismissed = true;
    } else dismiss();
  };
  const onHidden = () => { leave(); onBlur(); };

  const passive = { capture: true, passive: true };
  const ends: (() => void)[] = [tooltips.subscribe(dismiss)];
  const on = (target: EventTarget, type: string, run: (event: never) => void) => {
    target.addEventListener(type, run as EventListener, passive);
    ends.push(() => target.removeEventListener(type, run as EventListener, passive));
  };
  on(doc, "pointerover", onOver);
  on(doc, "pointerout", onOut);
  on(doc, "pointermove", onMove);
  on(doc, "pointerdown", dismiss);
  on(doc, "pointerup", onUp);
  on(doc, "dragstart", dismiss);
  on(doc, "focusin", onFocus);
  on(doc, "focusout", onBlur);
  on(doc, "keydown", onKey);
  on(doc, "scroll", onScroll);
  on(doc, "visibilitychange", onHidden);
  on(win, "resize", dismiss);
  const onWindowBlur = (event: Event) => { if (event.target === win) onHidden(); };
  on(win, "blur", onWindowBlur);

  return () => {
    for (const end of ends) end();
    leave();
    drop();
    shown = null;
    observer.disconnect();
    gone?.disconnect();
    resized?.disconnect();
    close();
    tip.node.remove();
  };
}
