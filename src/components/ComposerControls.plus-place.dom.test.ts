// @vitest-environment happy-dom
// #8289: the + menu opened partly outside the window and its labels were cut
// on the right ("Attach f", "Teach a", "Listen to"). It hung from the +'s
// start edge with no measure, so a + moved right of the field (Customize) or
// a narrow window ran it past the message box's shell, which clips its
// overflow on x (chatComposerShellClass). It is placed like the app's other
// popovers (AnchoredPopover, placeAnchored): above the + by the composer's
// rise, flipped or shifted so it stays 8px inside the shell and the window,
// and kept in the composer, where its Model row folds by container query.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ComposerPlusMenu, type PlusMenuItem } from "./ComposerControls";
import { COMPOSER_POPOVER_RISE } from "./menu-look";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number; x: number; y: number };
const rect = (left: number, top: number, width: number, height: number): Box => ({
  left, top, right: left + width, bottom: top + height, width, height, x: left, y: top,
});

const items: PlusMenuItem[] = [
  { id: "attach", label: "Attach files", icon: null, onSelect: () => {} },
  { id: "gif", label: "GIF", icon: null, onSelect: () => {} },
  { id: "teach", label: "Teach a task", icon: null, onSelect: () => {} },
  { id: "listen", label: "Listen to a conversation", icon: null, onSelect: () => {} },
];

let host: HTMLDivElement;
let root: Root;
const original = HTMLElement.prototype.getBoundingClientRect;

/** The layout the real app measured, given to happy-dom (no layout engine). */
function layout({ shell, plus, menu }: { shell: Box; plus: Box; menu: { width: number; height: number } }) {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.hasAttribute("data-composer-shell")) return shell as DOMRect;
    if (this.hasAttribute("data-composer-plus-menu")) return rect(0, 0, menu.width, menu.height) as DOMRect;
    // the + and the wrapper that holds it (and is the menu's positioned parent)
    if (this.hasAttribute("data-composer-plus") || this.querySelector(":scope > [data-composer-plus]")) return plus as DOMRect;
    return original.call(this);
  };
}

/** The menu's box in the window: its offsets from the +'s wrapper, which
 * the CSS alone (absolute, at the wrapper's top left) leaves at 0. */
function menuBox(plus: Box, menu: { width: number; height: number }) {
  const element = host.querySelector<HTMLElement>("[data-composer-plus-menu]")!;
  const left = plus.left + (Number.parseFloat(element.style.left) || 0);
  const top = plus.top + (Number.parseFloat(element.style.top) || 0);
  const maxHeight = Number.parseFloat(element.style.maxHeight) || Number.POSITIVE_INFINITY;
  const height = Math.min(menu.height, maxHeight);
  return { left, right: left + menu.width, top, bottom: top + height, maxHeight };
}

function open(align?: "start" | "end") {
  const shell = document.createElement("div");
  shell.setAttribute("data-composer-shell", "");
  host.appendChild(shell);
  root = createRoot(shell);
  act(() => root.render(createElement(ComposerPlusMenu, { items, initialOpen: true, align })));
}

beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  HTMLElement.prototype.getBoundingClientRect = original;
});

function windowOf(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

describe("the + menu stays inside the window (#8289)", () => {
  it("a + moved right of the field, near the window's right edge: the menu ends on the +'s end edge, every label whole", () => {
    windowOf(480, 720);
    const plus = rect(404, 640, 28, 28);
    const menu = { width: 260, height: 180 };
    layout({ shell: rect(0, 560, 480, 160), plus, menu });
    open("end");
    const box = menuBox(plus, menu);
    expect(box.right).toBe(plus.right);
    expect(box.left).toBeGreaterThanOrEqual(8);
    expect(box.bottom).toBe(plus.top - COMPOSER_POPOVER_RISE);
  });

  it("a + at its start edge too near the right side is shifted back 8px inside the window", () => {
    windowOf(480, 720);
    const plus = rect(404, 640, 28, 28);
    const menu = { width: 260, height: 180 };
    layout({ shell: rect(0, 560, 480, 160), plus, menu });
    open();
    const box = menuBox(plus, menu);
    expect(box.right).toBe(480 - 8);
    expect(box.bottom).toBe(plus.top - COMPOSER_POPOVER_RISE);
  });

  it("stays inside the message box's shell, which clips it, when the shell ends before the window (a panel open on the right)", () => {
    windowOf(1280, 800);
    const plus = rect(860, 720, 28, 28);
    const menu = { width: 300, height: 180 };
    layout({ shell: rect(300, 640, 600, 160), plus, menu });
    open();
    const box = menuBox(plus, menu);
    expect(box.right).toBeLessThanOrEqual(900 - 8);
    expect(box.left).toBeGreaterThanOrEqual(300 + 8);
  });

  it("a narrow window, the + at the left: the menu keeps its start edge on the + while it fits", () => {
    windowOf(390, 760);
    const plus = rect(24, 680, 28, 28);
    const menu = { width: 300, height: 220 };
    layout({ shell: rect(0, 600, 390, 160), plus, menu });
    open();
    const box = menuBox(plus, menu);
    expect(box.left).toBe(plus.left);
    expect(box.right).toBeLessThanOrEqual(390 - 8);
    expect(box.bottom).toBe(plus.top - COMPOSER_POPOVER_RISE);
  });

  it("a window too short for it: the menu takes the room above, never past the top, and scrolls inside", () => {
    windowOf(480, 300);
    const plus = rect(24, 220, 28, 28);
    const menu = { width: 260, height: 400 };
    layout({ shell: rect(0, 160, 480, 140), plus, menu });
    open();
    const box = menuBox(plus, menu);
    expect(box.top).toBeGreaterThanOrEqual(8);
    expect(box.bottom).toBe(plus.top - COMPOSER_POPOVER_RISE);
    expect(box.maxHeight).toBeLessThanOrEqual(plus.top - COMPOSER_POPOVER_RISE - 8);
  });

  it("stays in the composer (its Model row folds by the capsule's container query), never portalled to the body", () => {
    windowOf(1280, 800);
    const plus = rect(24, 720, 28, 28);
    layout({ shell: rect(0, 640, 1280, 160), plus, menu: { width: 260, height: 180 } });
    open();
    const menu = document.querySelector("[data-composer-plus-menu]")!;
    expect(host.contains(menu)).toBe(true);
    expect(menu.parentElement!.querySelector(":scope > [data-composer-plus]")).not.toBeNull();
  });
});

describe("the + right of the field (#8289)", () => {
  it("the message box hands that side to the + menu, which then ends on the +'s end edge", () => {
    const shell = readFileSync(join(import.meta.dirname, "Composer.tsx-parts/ComposerShell.tsx"), "utf8");
    const cluster = readFileSync(join(import.meta.dirname, "Composer.tsx-parts/ComposerPlusCluster.tsx"), "utf8");
    expect(shell).toMatch(/const plusOnTrailing = slots\.right\.includes\("plus"\);[\s\S]*trailing=\{plusOnTrailing\}/);
    expect(cluster).toContain('align={trailing ? "end" : "start"}');
  });
});
