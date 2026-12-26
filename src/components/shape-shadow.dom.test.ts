// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { engineFrame, runtimeStill, moodFrame, shapeDefinition, type StillFrame } from "./shape-avatar";
import { SHADOW_LAYERS } from "./mascot-shadow";
import { bodyPlace, paintShadow } from "./shape-shadow";

const css = skinBlockSheets();
const BOX = { size: 101, edge: 54 };

/** Every blur the canvases were asked for, and what each frame drew. */
let blurs: number[] = [];
let drawn: { canvas: HTMLCanvasElement; at: number[] }[] = [];

/** Custom properties as a browser inherits them. */
function inheritCustomProperties() {
  const real = window.getComputedStyle.bind(window);
  vi.stubGlobal("getComputedStyle", (element: HTMLElement) => {
    const style = real(element);
    return {
      opacity: "1",
      overflow: element.style?.overflow || "visible",
      getPropertyValue(name: string) {
        for (let at: HTMLElement | null = element; at && name.startsWith("--"); at = at.parentElement) if (at.style?.getPropertyValue(name)) return at.style.getPropertyValue(name);
        return style.getPropertyValue(name);
      },
    };
  });
}

beforeEach(() => {
  inheritCustomProperties();
  blurs = [];
  drawn = [];
  vi.stubGlobal("Path2D", class {});
  const contexts = new WeakMap<HTMLCanvasElement, unknown>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let at: number[] = [];
    const known = contexts.get(this) ?? {
      canvas: this,
      resetTransform() { at = []; }, setTransform(...m: number[]) { at = m; }, transform() {}, save() {}, restore() {},
      clearRect() {}, fill() {}, stroke() {}, beginPath() {}, roundRect() {},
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
const breath = (time: number) => {
  const flat = engineFrame(definition, "idle", { time, reducedMotion: false });
  return { paths: flat.paths.map((path) => [path.id, path.d, path.evenOdd, path.box.w * path.box.h]), root: flat.root, shapes: flat.shapes } as StillFrame;
};
function mascot(filter: string) {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.setProperty("--mascot-filter", filter);
  host.style.setProperty("--mascot-shadow-color", "rgba(0,0,0,0.35)");
  host.style.setProperty("--mascot-shadow-wide", "rgba(0,0,0,0.18)");
  const canvas = host.appendChild(document.createElement("canvas"));
  return { canvas, ctx: canvas.getContext("2d")! };
}

it("casts the shadows the skin's filter casts", () => {
  const filter = /--mascot-filter:\s*(drop-shadow[^;]*);/.exec(css)![1]!;
  const cast = [...filter.matchAll(/drop-shadow\(0 (\d+)(?:px)? (\d+)px var\((--[\w-]+)\)\)/g)].map(([, drop, blur, color]) => ({ drop: Number(drop), blur: Number(blur), color }));
  expect(cast).toEqual(SHADOW_LAYERS);
});

it("blurs once for a body that breathes, and moves that picture with it", () => {
  const { canvas, ctx } = mascot("drop-shadow(0 0 1px black)");
  const frames = Array.from({ length: 60 }, (_, i) => breath(i / 15));
  const turns = new Set(frames.map((frame) => bodyPlace(frame)!.turn));
  for (const frame of frames) paintShadow(ctx, "breath", frame, BOX, 2);
  // the three shadows of each outline the breath shows, and no more however many frames pass
  expect(turns.size).toBeLessThan(10);
  expect(blurs).toHaveLength(3 * turns.size);
  expect(blurs.slice(0, 3)).toEqual([4, 8, 32]);
  const places = drawn.filter((draw) => draw.canvas === canvas).map((draw) => draw.at.map((value) => value.toFixed(3)).join());
  expect(places).toHaveLength(60);
  expect(new Set(places).size).toBeGreaterThan(1);
  const before = blurs.length;
  for (const frame of frames) paintShadow(ctx, "breath", frame, BOX, 2);
  expect(blurs).toHaveLength(before);
});

it("tells the place of a still as of a frame", () => {
  expect(bodyPlace(moodFrame(runtimeStill(definition), "idle"))).toBeTruthy();
});

it("shares one picture between the mascots of a shape", () => {
  const still = moodFrame(runtimeStill(definition), "idle");
  paintShadow(mascot("drop-shadow(0 0 1px black)").ctx, "shared", still, BOX, 2);
  paintShadow(mascot("drop-shadow(0 0 1px black)").ctx, "shared", still, BOX, 2);
  expect(blurs).toHaveLength(3);
});

it("draws nothing in a skin that casts no shadow", () => {
  const { ctx } = mascot("none");
  paintShadow(ctx, "dark", breath(0), BOX, 2);
  expect(blurs).toEqual([]);
  expect(drawn).toEqual([]);
});

it("the skin's filter leaves a shape that draws its own shadow alone", () => {
  expect(css).toMatch(/\[data-own-shadow\]\s*\{\s*filter:\s*none;/);
});
