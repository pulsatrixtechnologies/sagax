// @vitest-environment happy-dom
// #7154, #7463. Check the painted SVG on one clock. Separate CSS boxes
// changed antialiasing and depth, so the original blink, gaze, drawSize and
// move checks now follow the actual eyes and their transform ancestors.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moodFrame } from "./shape-avatar";
import { ShapeEngine } from "./shape-engine";
import { ShapeStageContext } from "./shape-stage";
import { bakedStill, loadAllBakedStills } from "./shape-stills";
import { composeAffine, motionNumbers, type Affine } from "./shape-volume";
import { ShapeMascot, type ShapeMascotProps } from "./ShapeMascot";

const clock = vi.hoisted(() => ({ draw: (_time: number, _pointer: null): unknown => undefined }));
vi.mock("open-bot-avatar/dom", async (original) => ({
  ...await original<typeof import("open-bot-avatar/dom")>(),
  subscribeFrames(subscriber: typeof clock) {
    clock.draw = subscriber.draw;
    return () => {};
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
let now = 0;
beforeEach(async () => {
  await loadAllBakedStills();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now * 1000);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function tick(time: number) {
  now = time;
  return clock.draw(time, null);
}

async function draw(props: Partial<ShapeMascotProps>, yaw = 0) {
  const mascot = createElement(ShapeMascot, { shape: "circle", size: 96, color: "blue", detail: "full", trackPointer: false, ...props });
  const value = { view: { yaw, pitch: 0 }, holdGaze: true, previewState: null };
  await act(async () => root.render(yaw ? createElement(ShapeStageContext.Provider, { value }, mascot) : mascot));
  await new Promise((resolve) => setTimeout(resolve, 5));
  tick(0);
}

const body = () => host.querySelector<SVGGElement>("[data-shape-body]")!;
const eyes = () => Array.from(body().children).filter((node) => node.localName === "g");
const move = () => host.querySelector<SVGGElement>("g[data-shape-move]")!;
const orbit = { clip: "orbit", key: 1 } as const;
function orbitAt(time: number) {
  const engine = new ShapeEngine({ shape: "circle", expression: "neutral", color: "#112233" }, 0, 7);
  engine.play("orbit", 0);
  return engine.frame(time);
}

describe("live SVG depth", () => {
  it("draws the front arcs after the eyes and the back arcs before them", async () => {
    await draw({ move: orbit });
    tick(0.785);
    expect(eyes()).toHaveLength(2);
    expect(body().previousElementSibling?.querySelector("path")).toBeTruthy();
    expect(body().nextElementSibling?.querySelector("path")).toBeTruthy();
  });

  it.each(["thinking", "notify", "exclaim"] as const)("paints %s extras above the face", async (clip) => {
    await draw({ move: { clip, key: 1 } });
    tick(0.8);
    expect(eyes()).toHaveLength(2);
    expect(body().nextElementSibling?.childElementCount).toBeGreaterThan(0);
  });

  it("keeps the working ghost's eyes between the ribbon halves", async () => {
    await draw({ agentState: "working", shape: "ghost" });
    tick(2.5);
    const children = Array.from(body().children);
    const ribbons = children.filter((node) => node.hasAttribute("data-shape-ribbon"));
    expect(ribbons.length).toBeGreaterThan(1);
    expect(eyes()).toHaveLength(2);
    for (const eye of eyes()) {
      expect(children.indexOf(eye)).toBeGreaterThan(children.indexOf(ribbons[0]!));
      expect(children.indexOf(eye)).toBeLessThan(children.indexOf(ribbons.at(-1)!));
    }
  });

  it.each(["barbell", "witch-hat"] as const)("lets a nearer slice hide an eye on a turned %s", async (shape) => {
    await draw({ shape }, 1.2);
    tick(0.4);
    expect(body().querySelector("g ~ use")).toBeTruthy();
  });

  it("keeps both orbit extras on the move alone while thinking", async () => {
    await draw({ mood: "thinking", move: orbit });
    tick(0.785);
    expect(move().getAttribute("transform")).toBe(orbitAt(0.785).transform);
    for (const group of [move().firstElementChild, move().lastElementChild]) {
      expect(group?.childElementCount).toBeGreaterThan(0);
      expect(group?.hasAttribute("transform")).toBe(false);
    }
  });

  it("rotates the thinking offset and eyes with the body, move times pose", async () => {
    await draw({ mood: "thinking", move: orbit });
    const time = 0.6;
    tick(time);
    const frame = orbitAt(time);
    // At the quarter turn orbit has morphed into the triangle.
    expect(frame.morphed).toBeGreaterThanOrEqual(0.5);
    const pose = moodFrame(bakedStill("pick")!, "thinking");
    const outer = motionNumbers(frame.motion);
    expect(Math.abs(outer[1])).toBeGreaterThan(0.2);
    expect(move().getAttribute("transform")).toBe(frame.transform);
    const transforms: Affine[] = [];
    for (let node: Element | null = body(); node; node = node.parentElement) {
      const attr = node.getAttribute("transform");
      if (attr === frame.transform) transforms.push(outer);
      else if (attr) transforms.push(attr.slice(7, -1).split(" ").map(Number) as Affine);
    }
    const actual = transforms.reduceRight(composeAffine);
    const expected = composeAffine(outer, [...pose.root]);
    expected.forEach((n, i) => expect(actual[i]).toBeCloseTo(n, 2));
    expect(eyes()).toHaveLength(2);
  });
});

// [M-20261230-097] the engine flattens a waiting bot's eyes to slits, and a bot waits for as long as its card is open:
// it slept on through its conversation being opened and a message being written to it (#11390)
describe("a waiting mascot's eyes, live (#11390)", () => {
  /** How many of these moments show both eyes open (a blink is short), each a pill and never a slit. */
  const openMoments = (from: number, to: number) => {
    let open = 0;
    for (let time = from; time < to; time += 0.1) {
      tick(time);
      const pills = eyes().map((eye) => eye.querySelector("rect"));
      expect(pills.every(Boolean), `slit at ${time.toFixed(1)}s`).toBe(true);
      if (pills.every((pill) => Number(pill!.getAttribute("height")) > Number(pill!.getAttribute("width")))) open += 1;
    }
    return open;
  };

  it("stay open while it waits, and while it goes back to rest", async () => {
    await draw({ agentState: "waiting" });
    expect(openMoments(0.1, 10)).toBeGreaterThan(80);
    await act(async () => root.render(createElement(ShapeMascot, { shape: "circle", size: 96, color: "blue", detail: "full", trackPointer: false, agentState: "idle" })));
    expect(openMoments(10, 12)).toBeGreaterThan(14);
  });
});

describe("live node reuse", () => {
  it("keeps the idle slices and eyes through gaze and a full blink", async () => {
    await draw({});
    let held = 0;
    const heights = [];
    for (let i = 1; i <= 360; i++) {
      const eye = eyes()[0]!;
      const slice = body().querySelector("use");
      tick(i / 30);
      if (eyes()[0] === eye && body().querySelector("use") === slice) held++;
      heights.push(Number(eyes()[0]!.querySelector("rect")?.getAttribute("height")));
    }
    expect(held).toBeGreaterThan(300);
    expect(Math.min(...heights)).toBeLessThan(Math.max(...heights) / 2);
  });

  it("keeps both eyes in the moving body during a wink", async () => {
    await draw({ move: { clip: "wink", key: 1 } });
    tick(0.6);
    expect(move().getAttribute("transform")).toBeTruthy();
    expect(eyes()).toHaveLength(2);
  });

  // #7154. The eyes over a skin follow the same pose without replacing
  // their groups and invalidating styles throughout the page on each frame.
  it("keeps the skin eye groups while the mascot moves", async () => {
    await draw({ skin: "galaxy" });
    const layer = host.querySelector("[data-shape-skin-face]")!.nextElementSibling!;
    const first = layer.firstElementChild;
    expect(first).toBeTruthy();
    const before = layer.innerHTML;
    tick(0.4);
    expect(layer.innerHTML).not.toBe(before);
    expect(layer.firstElementChild).toBe(first);
  });

  it("keeps skin eyes over the face through a mood change and restores the still on stop", async () => {
    for (const mood of ["idle", "thinking"] as const) {
      await draw({ skin: "neon", mood });
      tick(0.4);
      const face = host.querySelector("[data-shape-skin-face]")!;
      expect(face.nextElementSibling?.childElementCount).toBe(2);
      expect(face.nextElementSibling?.nextElementSibling).toBeTruthy();
    }
    await draw({ skin: "neon", mood: "thinking", detail: "static", animated: false });
    expect(host.querySelector("[data-shape-live]")).toBeNull();
    expect(host.querySelector("[data-shape-skin-face]")?.nextElementSibling?.childElementCount).toBe(2);
  });

  it("scales the root and eyes together in the laid-out viewBox", async () => {
    await draw({ size: 44, drawSize: 120 });
    tick(0.4);
    const svg = body().closest("svg")!;
    expect(svg.parentElement?.style.width).toBe("120px");
    expect(svg.getAttribute("viewBox")).toBe("0 0 100 100");
    expect(svg.classList.contains("w-[84%]")).toBe(true);
    expect(eyes()).toHaveLength(2);
    expect(body().getAttribute("transform")).toBeTruthy();
  });
});

// #7154. A small live mascot (the sidebar's) handed the engine's clock a wait
// in seconds, which kept the clock waking on every display frame to see
// whether it was due: the page rendered frames that drew nothing. It now
// rests on the clock between its frames; one timer wakes it when they are due.
describe("small live mascot cadence", () => {
  it("lets the clock rest between its frames and draws thirty times a second", async () => {
    await draw({ size: 44, alive: true });
    const svg = () => body().closest("svg")!.innerHTML;
    expect(tick(1)).toBe(false);
    const drawn = svg();
    // a display frame before the next one is due: no drawing, and the clock may sleep
    expect(tick(1 + 1 / 120)).toBe(false);
    expect(svg()).toBe(drawn);
    expect(tick(1 + 1 / 60)).toBe(false);
    expect(svg()).toBe(drawn);
    // due again
    expect(tick(1 + 2 / 60)).toBe(false);
    expect(svg()).not.toBe(drawn);
  });

  it("keeps the large mascot on every display frame", async () => {
    await draw({ size: 160 });
    expect(tick(1)).toBe(true);
    expect(tick(1 + 1 / 60)).toBe(true);
  });

  it("draws nothing and arms no wake while the page is hidden", async () => {
    await draw({ size: 44, alive: true });
    expect(tick(1)).toBe(false);
    const svg = () => body().closest("svg")!.innerHTML;
    const drawn = svg();
    const timers = vi.spyOn(window, "setTimeout");
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    try {
      // due again, and still nothing: no drawing, and no timer to wake the clock
      for (let frame = 1; frame <= 6; frame++) expect(tick(1 + frame / 30)).toBe(false);
      expect(svg()).toBe(drawn);
      expect(timers).not.toHaveBeenCalled();
    } finally {
      delete (document as { hidden?: boolean }).hidden;
    }
    // shown again: the next frame draws
    expect(tick(1 + 7 / 30)).toBe(false);
    expect(svg()).not.toBe(drawn);
  });
});
