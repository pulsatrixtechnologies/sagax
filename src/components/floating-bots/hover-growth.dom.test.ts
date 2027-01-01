// @vitest-environment happy-dom
// The floating mascot under a real pointer (#11690): it is marked grown while
// the pointer is over its painted pixels, holds it over the spots its
// outline left by growing, and lets go when the pointer leaves.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloatingBotView } from "./FloatingBotView";
import { HOVER_GROWTH } from "./hover-controls";
import { mascotFields, type FloatingSnapshot } from "./protocol";
import { OWL_SIZE } from "./stage-size";

const snapshot = {
  v: 1, id: "bot_a", name: "Orion", label: "Orion", color: "green", skin: "none", avatar: null, pose: "idle", reduced: false, retro: false,
  sparkle: 0, locale: "en", menu: [], balloon: null, ...mascotFields({}), mascot: { character: "crab", skins: { crab: "plain" } },
} as FloatingSnapshot;

let host: HTMLElement;
let root: Root;
/** Where the character has paint, in the page. */
let painted: (x: number, y: number) => boolean;
const mover = { coords: "screen" as const, moveBy: vi.fn(), moved: vi.fn() };
const interactive = vi.fn();
const stage = () => host.querySelector<HTMLElement>(".fb-stage")!;
const art = () => host.querySelector<HTMLElement>(".fb-art")!;

async function point(type: string, x: number, y: number, more: PointerEventInit = {}) {
  await act(async () => {
    art().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, screenX: x, screenY: y, pointerId: 1, pointerType: "mouse", ...more }));
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mover.moveBy.mockClear();
  mover.moved.mockClear();
  interactive.mockClear();
  painted = (x, y) => Math.hypot(x - 60, y - 60) < 40;
  document.elementFromPoint = (x, y) => (painted(x, y) ? host.querySelector(".fb-body svg path, .fb-body svg g, .fb-body img") : null);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(FloatingBotView, { snapshot, onEvent: () => undefined, mover, interactive })));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the floating mascot under the pointer", () => {
  it("grows over its painted pixels, and comes back when the pointer leaves", async () => {
    expect(stage().hasAttribute("data-hover")).toBe(false);
    // its empty corner is not the character
    await point("pointermove", 5, 5);
    expect(stage().hasAttribute("data-hover")).toBe(false);
    await point("pointermove", 60, 60);
    expect(stage().hasAttribute("data-hover")).toBe(true);
    expect(interactive).toHaveBeenLastCalledWith(true);
    await point("pointermove", 5, 5);
    expect(stage().hasAttribute("data-hover")).toBe(false);
    expect(interactive).toHaveBeenLastCalledWith(false);
  });

  it("keeps the pointer where growing moved its outline from under it", async () => {
    await point("pointermove", 60, 22);
    expect(stage().hasAttribute("data-hover")).toBe(true);
    // grown, its paint there is higher up: nothing under the pointer itself any more
    const side = OWL_SIZE * HOVER_GROWTH;
    const grow = host.querySelector<HTMLElement>(".fb-grow")!;
    grow.getBoundingClientRect = () => new DOMRect(60 - side / 2, 60 - side / 2, side, side);
    painted = (_x, y) => y < 18;
    await point("pointermove", 60, 22);
    expect(stage().hasAttribute("data-hover")).toBe(true);
    await point("pointermove", 60, 50);
    expect(stage().hasAttribute("data-hover")).toBe(false);
  });

  it("stays grown while carried, and ends the move when the system takes the pointer", async () => {
    await point("pointermove", 60, 60);
    await point("pointerdown", 60, 60, { button: 0 });
    await point("pointermove", 160, 60);
    expect(mover.moveBy).toHaveBeenCalledWith(100, 0);
    expect(stage().hasAttribute("data-hover")).toBe(true);
    await point("pointercancel", 160, 60);
    expect(mover.moved).toHaveBeenCalledTimes(1);
  });
});

describe("the growth's style", () => {
  const css = readFileSync(join(__dirname, "floating-bots.css"), "utf8");

  it("moves a transform alone, on the motion tokens", () => {
    const rule = /\.fb-root \.fb-grow \{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toContain("transition: transform var(--transition-duration-micro) var(--ease-out-quint);");
    for (const [, body] of css.matchAll(/\.fb-stage\[data-hover\][^{]*\.fb-grow \{([^}]*)\}/g)) expect(body!.trim()).toMatch(/^transform: scale\([^;]+\);$/);
  });
});
