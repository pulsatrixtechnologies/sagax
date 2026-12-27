// What the app's row, a conversation and the composer dock hold, written on them as attributes (#10180).
//
// `.app-shell-row` holds the whole app, `[data-approval-column]` a whole conversation and `[data-composer-dock]` the
// message box. A rule that asks one of them with :has() makes Chromium look at everything in it again at every key and
// every scrolled row, so the element that carries the fact says so itself, on its way in and out of the page: an
// attribute on the container it sits in. Every host is covered the same way, because the container is found from the
// element and never named by the host.
//
// styles.css reads these attributes; scripts/testing/has-subject-cost.test.ts refuses :has() on those containers and
// checks that each element a rule depends on wears its mark.
import { useCallback, useLayoutEffect, type Ref, type RefCallback, type RefObject } from "react";

/** How many elements state each fact, so one may leave while another stays. */
const held = new WeakMap<Element, Map<string, number>>();

function hold(host: Element, name: string): () => void {
  const facts = held.get(host) ?? new Map<string, number>();
  held.set(host, facts);
  facts.set(name, (facts.get(name) ?? 0) + 1);
  if (!host.hasAttribute(name)) host.setAttribute(name, "");
  return () => {
    const left = facts.get(name)! - 1;
    facts.set(name, left);
    if (left === 0) host.removeAttribute(name);
  };
}

const none = () => {};
type Mark = (node: Element) => () => void;

/** Everywhere inside the row, the way `.app-shell-row:has(x)` read it. */
const inRow = (name: string): Mark => (node) => {
  const row = node.parentElement?.closest(".app-shell-row");
  return row ? hold(row, name) : none;
};

/** A column of the row itself, the way `.app-shell-row:has(> x)` read it. */
const columnOfRow = (name: string): Mark => (node) => {
  const row = node.parentElement;
  return row?.classList.contains("app-shell-row") ? hold(row, name) : none;
};

const both = (...marks: Mark[]): Mark => (node) => {
  const undo = marks.map((mark) => mark(node));
  return () => { for (const leave of undo) leave(); };
};

/** A callback ref, one per fact and never remade: React then runs it only as the element comes and goes. */
const refOf = (mark: Mark): RefCallback<Element> => (node) => (node ? mark(node) : undefined);

/** Wears `.content-topbar`. */
export const shellTopbar = refOf(inRow("data-shell-topbar"));
/** Lays a light header over the top band: New message, an open page. */
export const shellCover = refOf(inRow("data-shell-cover"));
/** The bot's panel as a column of the row. */
export const shellPanel = refOf(columnOfRow("data-shell-panel"));
/** The bot's panel as a floating card, a column of the row. */
export const shellPanelCard = refOf(both(columnOfRow("data-shell-panel"), columnOfRow("data-shell-panel-card")));
const call = inRow("data-shell-call");
/** A live call's bar: in its conversation's header, or in the row under it. */
export const shellCall = {
  header: refOf(both(call, inRow("data-shell-call-header"))),
  flow: refOf(call),
};

/** The card that waits for an answer, in the strip that floats over a composer dock. The dock says so, and so does the
 * chat's bottom edge when the dock is its own child. */
export const dockPinned = refOf((node) => {
  const dock = node.closest("[data-composer-waiting-overlay]")?.parentElement;
  if (!dock?.hasAttribute("data-composer-dock")) return none;
  const edge = dock.parentElement;
  const undo = [hold(dock, "data-dock-pinned"), edge?.hasAttribute("data-chat-bottom-edge") ? hold(edge, "data-dock-pinned") : none];
  return () => { for (const leave of undo) leave(); };
});

/** The focus rail, a column of the row: there, and where it stands (the way `.app-shell-row:has(> [data-focus-rail])`
 * and its "end" and "hidden" values read it). */
export function useShellFocusRail(rail: RefObject<Element | null>, stand: string) {
  useLayoutEffect(() => {
    const node = rail.current;
    if (!node) return;
    return both(columnOfRow("data-shell-focus-rail"),
      stand === "end" ? columnOfRow("data-shell-focus-rail-end") : () => none,
      stand === "hidden" ? columnOfRow("data-shell-focus-rail-hidden") : () => none)(node);
  }, [rail, stand]);
}

const focusCover = inRow("data-shell-focus-cover");
/** A page panel or the library stage drawn over the app: while the rail stands it hides, the way
 * `.app-shell-row:has([data-page-panel], [data-library-stage])` read it. */
export const shellFocusCover = refOf(focusCover);
/** The same fact for an element that keeps its own ref and wears the panel only some of its life. */
export function useShellFocusCover(node: RefObject<Element | null>, covered: boolean) {
  useLayoutEffect(() => (node.current && covered ? focusCover(node.current) : undefined), [node, covered]);
}

/** A request to read whole, open in a conversation: every column around it says so. */
export const requestOpen = refOf((node) => {
  const undo: (() => void)[] = [];
  for (let column = node.parentElement?.closest("[data-approval-column]"); column; column = column.parentElement?.closest("[data-approval-column]")) {
    undo.push(hold(column, "data-request-open"));
  }
  return () => { for (const leave of undo) leave(); };
});

/** A mark on an element that already has a ref. */
export function useMarkedRef<T extends Element>(own: Ref<T> | undefined, mark: RefCallback<Element>): RefCallback<T> {
  return useCallback((node: T | null) => {
    if (!node) return;
    const leave = mark(node);
    const release = typeof own === "function" ? own(node) : undefined;
    if (own && typeof own === "object") own.current = node;
    return () => {
      if (typeof leave === "function") leave();
      if (typeof release === "function") release();
      else if (typeof own === "function") own(null);
      else if (own) own.current = null;
    };
  }, [own, mark]);
}

/** The sidebar, a column of the row: there at all, folded to icons, wearing the logo. */
export function useShellSidebar(sidebar: RefObject<Element | null>, icons: boolean, logo: boolean) {
  useLayoutEffect(() => {
    const node = sidebar.current;
    if (!node) return;
    const leave = both(columnOfRow("data-shell-sidebar"), icons ? columnOfRow("data-shell-sidebar-icons") : () => none,
      logo ? inRow("data-shell-logo") : () => none)(node);
    return leave;
  }, [sidebar, icons, logo]);
}
