// @vitest-environment happy-dom
// The three rendering findings of the independent review of #7226, checked on
// the real component, not on the paint helpers alone: the root and the eyes
// move together on the live loop, a blink is a CSS scale (the svg stays as it
// was drawn open), and a holder that lays the mascot out larger than its box
// (drawSize) moves the drawing by the pixels it really takes (#7154).
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { ShapeMascot, LIVE_MIN } = await import("./ShapeMascot");

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function frames(count: number): Promise<void> {
  for (let i = 0; i < count; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 16)); });
}

/** The six numbers of a CSS matrix() on an element, or null. */
function cssMatrix(el: Element | null | undefined): number[] | null {
  const match = /^matrix\(([^)]+)\)$/.exec((el as HTMLElement | null)?.style.transform ?? "");
  return match ? match[1]!.split(",").map(Number) : null;
}

const motionBox = () => host.querySelector<HTMLElement>("[data-shape-motion]");
const eyeLayer = () => host.querySelector("[data-shape-eyes]");
const eyeBox = (index: number) => eyeLayer()?.children[index] as HTMLElement | undefined;

describe("a live mascot's root and eyes move together", () => {
  it("moves the root on the box and the eyes on their own layer, never an svg attribute", async () => {
    await act(async () => {
      root.render(createElement(ShapeMascot, { shape: "circle", color: "blue", size: LIVE_MIN, animated: true, detail: "full", label: null }));
    });
    await frames(4);
    // the root (breath, roll) is a CSS transform on the box around the drawing
    const rootMatrix = cssMatrix(motionBox());
    expect(rootMatrix).not.toBeNull();
    // the body group keeps no SVG transform attribute: the root is not an attr
    const body = host.querySelector("[data-shape-body]");
    expect(body?.hasAttribute("transform")).toBe(false);
    // both eyes sit on their own HTML boxes, each with a CSS transform
    expect(eyeLayer()?.childElementCount).toBe(2);
    for (const index of [0, 1]) {
      const matrix = cssMatrix(eyeBox(index));
      expect(matrix).not.toBeNull();
      expect(eyeBox(index)?.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    }
  });

  it("blinks by scaling the eye box: the pill svg stays the height it was drawn open", async () => {
    await act(async () => {
      root.render(createElement(ShapeMascot, { shape: "circle", color: "blue", size: LIVE_MIN, animated: true, detail: "full", label: null }));
    });
    const heights = new Set<number>();
    let minScaleY = 1;
    for (let i = 0; i < 400; i++) {
      await frames(1);
      const rect = eyeBox(0)?.firstElementChild?.querySelector("rect");
      const height = rect ? Number(rect.getAttribute("height")) : 0;
      if (height > 0) heights.add(Math.round(height * 10) / 10);
      const scale = cssMatrix(eyeBox(0))?.[3];
      if (scale !== undefined && scale < minScaleY) minScaleY = scale;
    }
    // the blink ran: the eye closed by a CSS scale well under the open one
    expect(minScaleY).toBeLessThan(0.5);
    // and the svg was never rewritten to show it: the pill kept one open height
    expect(heights.size).toBe(1);
  });

  it("a move plays over the same loop: the root keeps moving and the eyes stay on the layer", async () => {
    await act(async () => {
      root.render(createElement(ShapeMascot, { shape: "circle", color: "blue", size: LIVE_MIN, animated: true, detail: "full", move: { clip: "wink", key: 1 }, label: null }));
    });
    await frames(4);
    // the move is playing on the same live loop: the root still carries a CSS
    // transform, and the eyes are still two HTML boxes (not rewritten into the svg)
    expect(host.querySelector(".shape-mascot")?.getAttribute("data-shape-move")).toBeTruthy();
    expect(cssMatrix(motionBox())).not.toBeNull();
    expect(eyeLayer()?.childElementCount).toBe(2);
    for (const index of [0, 1]) expect(cssMatrix(eyeBox(index))).not.toBeNull();
  });

  // A wink has almost no rotation. Orbit exposes a move applied only inside the svg.
  it("rotates both the drawing and the HTML eyes through the same orbit", async () => {
    await act(async () => {
      root.render(createElement(ShapeMascot, { shape: "circle", color: "blue", size: LIVE_MIN, animated: true, move: { clip: "orbit", key: 1 } }));
    });
    // Wait for the first quarter turn without assuming a particular frame rate.
    await frames(2);
    await expect.poll(() => Math.abs(cssMatrix(motionBox())?.[1] ?? 0)).toBeGreaterThan(0.8);
    expect(motionBox()?.contains(host.querySelector("[data-shape-body]"))).toBe(true);
    expect(motionBox()?.contains(eyeLayer())).toBe(true);
    expect(eyeLayer()?.childElementCount).toBe(2);
    expect(host.querySelector("[data-shape-body]")?.closest("[transform]")).toBeNull();
  });

  // React can restore the still on a mood change and reuse the live DOM on stop.
  it("keeps one eye pair through a mood redraw and restores the still when animation stops", async () => {
    const draw = async (mood: "idle" | "thinking", animated: boolean) => {
      await act(async () => {
        root.render(createElement(ShapeMascot, { shape: "circle", skin: "neon", color: "blue", size: LIVE_MIN, animated, detail: "full", mood }));
      });
      await frames(6);
    };
    const stillEyes = () => host.querySelector("[data-shape-skin-face]")?.nextElementSibling?.childElementCount;
    await draw("idle", true);
    expect(stillEyes()).toBe(0);
    await draw("thinking", true);
    expect(stillEyes()).toBe(0);
    expect(eyeLayer()?.childElementCount).toBe(2);
    await draw("thinking", false);
    expect(stillEyes()).toBe(2);
    expect(eyeLayer()?.childElementCount).toBe(0);
    expect(motionBox()?.style.transform).toBe("");
  });

  it("a skin's live eyes stay on the HTML layer, not in the svg's eyes group", async () => {
    await act(async () => {
      root.render(createElement(ShapeMascot, { shape: "circle", skin: "neon", color: "blue", size: LIVE_MIN, animated: true, detail: "full", label: null }));
    });
    await frames(4);
    // the still paints a skin's eyes into this <g>; the loop leaves it empty
    const face = host.querySelector("[data-shape-skin-face]");
    expect(face?.nextElementSibling?.childElementCount ?? -1).toBe(0);
    // and draws the live eyes on the HTML boxes instead
    expect(eyeLayer()?.childElementCount).toBe(2);
    for (const index of [0, 1]) expect(cssMatrix(eyeBox(index))).not.toBeNull();
  });

  it("scales the root and the eyes with the laid-out size, not the nominal one", async () => {
    // a holder that draws the mascot larger than its box (drawSize > size, the
    // one size rule of #5426) must move it by the pixels it really takes. Two
    // mascots on one clock share the engine's frame, so the only difference in
    // their CSS root translation is the 84% of the laid-out box: it scales with
    // drawSize, exactly.
    await act(async () => {
      root.render(createElement(Fragment, null,
        createElement(ShapeMascot, { shape: "circle", color: "blue", size: LIVE_MIN, animated: true, detail: "full", label: null }),
        createElement(ShapeMascot, { shape: "circle", color: "blue", size: LIVE_MIN, animated: true, detail: "full", drawSize: LIVE_MIN * 2, label: null }),
      ));
    });
    const ratios: number[] = [];
    for (let i = 0; i < 60; i++) {
      await frames(1);
      const boxes = host.querySelectorAll("[data-shape-motion]");
      const nominal = cssMatrix(boxes[0]);
      const laidOut = cssMatrix(boxes[1]);
      // skip the frames where the root's horizontal shift is too small for the
      // CSS matrix's two-decimal rounding to give a clean ratio
      if (nominal && laidOut && Math.abs(nominal[4]!) > 0.3) ratios.push(laidOut[4]! / nominal[4]!);
    }
    // the CSS root translation of the mascot drawn at twice the size is twice the
    // other's, on every frame that moves: the move scales with drawSize, not size
    expect(ratios.length).toBeGreaterThan(10);
    for (const ratio of ratios) expect(ratio).toBeCloseTo(2, 1);
  });
});