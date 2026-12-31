// What a person does in the Customize mode, for the component tests: touch an
// element, then use the bar that opens beside it. UiCustomizeChrome draws it.
import { act as reactAct } from "react";

import type { ZoneId } from "@/lib/ui-layout/types";

/** Also from a test that renders with flushSync. */
function act(run: () => void): void {
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const was = scope.IS_REACT_ACT_ENVIRONMENT;
  scope.IS_REACT_ACT_ENVIRONMENT = true;
  try { reactAct(run); } finally { scope.IS_REACT_ACT_ENVIRONMENT = was; }
}

type Which = { zone?: ZoneId; within?: ParentNode };

export function editable(id: string, { zone, within = document }: Which = {}): HTMLElement {
  const node = [...within.querySelectorAll<HTMLElement>("[data-ui-edit]")]
    .find((each) => each.getAttribute("data-ui-movable") === id && (!zone || each.getAttribute("data-ui-zone") === zone));
  if (!node) throw new Error(`Nothing to set: ${zone ?? ""} ${id}`);
  return node;
}

/** The bar of the element being set. */
export const bar = () => document.querySelector<HTMLElement>("[data-ui-customize-bar]");
export const barButton = (what: "grip" | "up" | "down" | "eye") => bar()?.querySelector<HTMLButtonElement>({
  grip: "[data-ui-customize-grip]", up: '[data-ui-movable-step="up"]', down: '[data-ui-movable-step="down"]', eye: "[data-ui-movable-hide], [data-ui-movable-show]",
}[what]) ?? null;

export function touch(id: string, which?: Which): void {
  const node = editable(id, which);
  // A second touch would select the block around it.
  if (bar()?.dataset.uiCustomizeBar === id && (!which?.zone || bar()!.dataset.uiCustomizeBarZone === which.zone)) return;
  const at = { bubbles: true, cancelable: true, clientX: 0, clientY: 0, button: 0 };
  act(() => {
    for (const type of ["pointerdown", "pointerup"]) (node.firstElementChild ?? node).dispatchEvent(new PointerEvent(type, { ...at, isPrimary: true, pointerId: 1, pointerType: "touch" }));
    (node.firstElementChild ?? node).dispatchEvent(new MouseEvent("click", at));
  });
  const opened = bar();
  if (opened?.dataset.uiCustomizeBar !== id) throw new Error(`The bar of ${id} did not open: ${opened?.dataset.uiCustomizeBar}`);
}

export function press(id: string, what: "up" | "down" | "eye", which?: Which): void {
  touch(id, which);
  act(() => barButton(what)!.click());
}

export function key(id: string, name: string, which?: Which): void {
  const node = editable(id, which);
  act(() => { (node.firstElementChild ?? node).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
}

/** One drag with the mouse, from an element to another. */
export function drag(from: string, to: string, which?: Which): void {
  const [start, end] = [from, to].map((id) => { const node = editable(id, which); return node.firstElementChild ?? node; }) as [Element, Element];
  const under = document.elementFromPoint;
  document.elementFromPoint = () => end;
  const fire = (type: string, x: number) => act(() => {
    start.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: 0 }));
  });
  try {
    fire("pointerdown", 0);
    fire("pointermove", 40);
    fire("pointerup", 40);
  } finally { document.elementFromPoint = under; }
}
