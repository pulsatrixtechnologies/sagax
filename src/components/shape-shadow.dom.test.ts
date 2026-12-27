// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { engineFrame, runtimeStill, moodFrame, shapeDefinition, type StillFrame } from "./shape-avatar";
import { inheritCustomProperties } from "./mascot-shadow.fixture";
import { SHADOW_LAYERS } from "./mascot-shadow";
import { bodyPlace, paintShadow } from "./shape-shadow";
import { MASCOT_SHAPES, type MascotShape } from "../../shared/mascot-look";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ShapeMascot, skinFace, skinRims } from "./ShapeMascot";
import { shapeSkinBase, shapeSkinLayers } from "./skin-fx/shape-skins";

const css = skinBlockSheets();
const BOX = { size: 101, edge: 54 };

/** Every blur the canvases were asked for, and what each frame drew. */
let blurs: number[] = [];
let strokes: number[][] = [];
let drawn: { canvas: HTMLCanvasElement; at: number[] }[] = [];

beforeEach(() => {
  inheritCustomProperties();
  blurs = [];
  drawn = [];
  strokes = [];
  vi.stubGlobal("Path2D", class {});
  const contexts = new WeakMap<HTMLCanvasElement, unknown>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let at: number[] = [];
    const known = contexts.get(this) ?? {
      canvas: this,
      resetTransform() { at = []; }, setTransform(...m: number[]) { at = m; }, transform() {}, save() {}, restore() {},
      clearRect() {}, fill() {}, stroke(this: CanvasRenderingContext2D) { strokes.push([this.lineWidth, this.globalAlpha]); }, lineWidth: 1, globalAlpha: 1, beginPath() {}, roundRect() {},
      set shadowBlur(value: number) { blurs.push(value); },
      drawImage: () => { drawn.push({ canvas: this, at }); },
    };
    contexts.set(this, known);
    return known as never;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const definition = shapeDefinition("squircle");
const breath = (time: number, body = definition) => {
  const flat = engineFrame(body, "idle", { time, reducedMotion: false });
  return { paths: flat.paths.map((path) => [path.id, path.d, path.evenOdd, path.box.w * path.box.h]), root: flat.root, shapes: flat.shapes } as StillFrame;
};
/** A minute of a shape at rest. */
const breaths = (shape: MascotShape) => Array.from({ length: 300 }, (_, i) => breath(i / 5, shapeDefinition(shape)));
function mascot(filter: string) {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.setProperty("--mascot-filter", filter);
  host.style.setProperty("--mascot-shadow-color", "rgba(0,0,0,0.35)");
  host.style.setProperty("--mascot-shadow-wide", "rgba(0,0,0,0.18)");
  const canvas = host.appendChild(document.createElement("canvas"));
  return canvas;
}

it("casts the shadows the skin's filter casts", () => {
  const filter = /--mascot-filter:\s*(drop-shadow[^;]*);/.exec(css)![1]!;
  const cast = [...filter.matchAll(/drop-shadow\(0 (\d+)(?:px)? (\d+)px var\((--[\w-]+)\)\)/g)].map(([, drop, blur, color]) => ({ drop: Number(drop), blur: Number(blur), color }));
  expect(cast).toEqual(SHADOW_LAYERS);
});

it("keeps the small moving shadow off the accelerated canvas path", () => {
  const canvas = mascot("drop-shadow(0 0 1px black)");
  paintShadow(canvas, "sidebar", breath(0), BOX, 2);
  const contexts = vi.mocked(HTMLCanvasElement.prototype.getContext).mock;
  const first = contexts.contexts.indexOf(canvas);
  expect(contexts.calls[first]).toEqual(["2d", { willReadFrequently: true }]);
});

it("does not resubmit the shadow for a frame with only an eye change", () => {
  const canvas = mascot("drop-shadow(0 0 1px black)");
  const frame = breath(0);
  paintShadow(canvas, "blink", frame, BOX, 2);
  paintShadow(canvas, "blink", { ...frame, shapes: frame.shapes.filter((shape) => shape.kind !== "eye") }, BOX, 2);
  expect(drawn.filter((draw) => draw.canvas === canvas)).toHaveLength(1);
  paintShadow(canvas, "blink", breath(0.5), BOX, 2);
  expect(drawn.filter((draw) => draw.canvas === canvas)).toHaveLength(2);
});

it("blurs once for a body that breathes, and moves that picture with it", () => {
  const canvas = mascot("drop-shadow(0 0 1px black)");
  const frames = Array.from({ length: 60 }, (_, i) => breath(i / 15));
  const turns = new Set(frames.map((frame) => bodyPlace(frame)!.turn));
  for (const frame of frames) paintShadow(canvas, "breath", frame, BOX, 2);
  // the three shadows of each outline the breath shows, and no more however many frames pass
  expect(turns.size).toBeLessThan(10);
  expect(blurs).toHaveLength(3 * turns.size);
  expect(blurs.slice(0, 3)).toEqual([4, 8, 32]);
  const places = drawn.filter((draw) => draw.canvas === canvas).map((draw) => draw.at.map((value) => value.toFixed(3)).join());
  expect(places).toHaveLength(60);
  expect(new Set(places).size).toBeGreaterThan(1);
  const before = blurs.length;
  for (const frame of frames) paintShadow(canvas, "breath", frame, BOX, 2);
  expect(blurs).toHaveLength(before);
});

it("casts nothing again for a page of twenty different shapes that breathe", () => {
  // the twenty that turn the most: those of several parts, then the others
  const turns = (shape: MascotShape) => new Set(breaths(shape).map((frame) => bodyPlace(frame)!.turn)).size;
  const shapes = MASCOT_SHAPES.map((shape) => ({ shape, turns: turns(shape) })).sort((a, b) => b.turns - a.turns).slice(0, 20).map(({ shape }) => shape);
  const page = shapes.map((shape) => ({ shape, canvas: mascot("drop-shadow(0 0 1px black)"), frames: breaths(shape) }));
  const play = () => { for (let i = 0; i < page[0]!.frames.length; i++) for (const { shape, canvas, frames } of page) paintShadow(canvas, `page ${shape}`, frames[i]!, BOX, 2); };
  play();
  const first = blurs.length;
  expect(first).toBeGreaterThan(0);
  play();
  expect(blurs).toHaveLength(first);
}, 60_000);

it("tells the place of a still as of a frame", () => {
  expect(bodyPlace(moodFrame(runtimeStill(definition), "idle"))).toBeTruthy();
});

it("shares one picture between the mascots of a shape", () => {
  const still = moodFrame(runtimeStill(definition), "idle");
  paintShadow(mascot("drop-shadow(0 0 1px black)"), "shared", still, BOX, 2);
  paintShadow(mascot("drop-shadow(0 0 1px black)"), "shared", still, BOX, 2);
  expect(blurs).toHaveLength(3);
});

it("casts what a skin draws along the outline, asked for once per shadow", () => {
  const still = moodFrame(runtimeStill(definition), "idle");
  const face = skinFace(still)!;
  const layers = shapeSkinLayers("neon", face.union, "#3b93f0", "t", false);
  const rims = skinRims(layers, shapeSkinBase("neon", "#3b93f0"));
  // the tube and the white line in it
  expect(rims).toEqual([{ width: 4, opacity: 1 }, { width: 1.3, opacity: 0.9 }]);
  const outline = vi.fn(() => ({ d: face.union, matrix: face.matrix, rims }));
  const canvas = mascot("drop-shadow(0 0 1px black)");
  paintShadow(canvas, "neon", still, BOX, 2, outline);
  paintShadow(canvas, "neon", still, BOX, 2, outline);
  expect(outline).toHaveBeenCalledOnce();
  expect(strokes).toEqual([[4, 1], [1.3, 0.9]]);
});

it("a skin with a line of its own casts it too", () => {
  const base = shapeSkinBase("gold", "#3b93f0");
  expect(base.stroke).toBeTruthy();
  expect(skinRims(shapeSkinLayers("gold", "M0 0H9V9Z", "#3b93f0", "t", false), base)).toEqual([{ width: base.strokeWidth, opacity: 1 }]);
});

it("draws nothing in a skin that casts no shadow", () => {
  const canvas = mascot("none");
  paintShadow(canvas, "dark", breath(0), BOX, 2);
  expect(blurs).toEqual([]);
  expect(drawn).toEqual([]);
});

it("the skin's filter leaves a shape that draws its own shadow alone", () => {
  expect(css).toMatch(/\[data-own-shadow\]\s*\{\s*filter:\s*none;/);
});

it("shares a custom shadow only across matching outlines even when IDs match", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  const root = createRoot(mascot("drop-shadow(0 0 1px black)").parentElement!);
  const square = "M10 10 L90 10 L90 90 L10 90 Z";
  const bar = "M10 18 L90 18 L90 82 L10 82 Z";
  const shape = (path: string) => createElement(ShapeMascot, {
    shape: "circle", color: "blue", size: 40, alive: true, animated: false,
    avatarDef: { version: 1, id: "sample", name: "Sample", body: { path }, eyes: { x: 50, y: 50, spacing: 18, scale: 0.7 } },
  });
  try {
    act(() => root.render(createElement("div", null, shape(square), shape(bar), shape(square))));
    expect(blurs).toHaveLength(2 * SHADOW_LAYERS.length);
  } finally {
    act(() => root.unmount());
  }
});
