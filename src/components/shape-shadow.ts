// The shadow of a shape that lives in the sidebar, drawn by the shape itself (mascot-shadow.ts, #10188): one picture
// per outline, on a bitmap of its own under the body's, wherever the body has moved. A breath, a tilt or a step moves
// the picture; only a body turned far enough to show another outline casts a new one. The body's bitmap is left as it
// is, to the pixel.
import type { Matrix } from "open-bot-avatar";
import { isMarkSlice, type StillFrame } from "./shape-avatar";
import { paintBitmap } from "./shape-bitmap";
import { castShadows, shadowInk, surface } from "./mascot-shadow";

/** The body's bitmap is `size` pixels wide; the shadow's reaches `edge` pixels further on every side. */
export interface ShadowBox {
  size: number;
  edge: number;
}

/** From the 0..100 box to the shadow's bitmap (paintBitmap's own scale). */
const onto = ({ size, edge }: ShadowBox): Matrix => {
  const scale = size / 150;
  return [scale, 0, 0, scale, edge + 25 * scale, edge + 25 * scale];
};

/** A shadow, and where the body stood when it was cast. */
interface Shadow {
  picture: HTMLCanvasElement;
  from: Matrix;
}

/** What the shelf of shadows may hold, in pixels (four bytes each: 64 MB). A breath shows a shape under about seven
 * turns, up to thirty for one of several parts: this is room for every turn of a page's twenty living mascots, all of
 * different shapes, so none is cast twice. Mascots of the same shape share theirs. */
const SHELF_PIXELS = 16_000_000;
let shelved = 0;
const shadows = new Map<string, Shadow>();

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

const inverse = ([a, b, c, d, e, f]: Matrix): Matrix | null => {
  const det = a * d - b * c;
  return Math.abs(det) < 1e-6 ? null : [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
};

/** A line drawn along a body's outline, in the 0..100 box. */
export interface Rim {
  width: number;
  opacity: number;
}

/** What a skin draws along the outline `d` of the face, placed by `matrix`. */
export interface Outline {
  d: string;
  matrix: Matrix;
  rims: readonly Rim[];
}

function strokeOutline(canvas: HTMLCanvasElement, { d, matrix, rims }: Outline) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const scale = canvas.width / 150;
  ctx.setTransform(scale, 0, 0, scale, 25 * scale, 25 * scale);
  ctx.transform(...matrix);
  ctx.strokeStyle = "#000";
  ctx.lineJoin = "round";
  const path = new Path2D(d);
  for (const { width, opacity } of rims) {
    ctx.lineWidth = width;
    ctx.globalAlpha = opacity;
    ctx.stroke(path);
  }
}

/** How far apart, in the 0..100 box, the body's ends may slide before the turn shows another outline: about half a
 * pixel on a sidebar's mascot. */
const TURN_STEP = 1.8;

/** Where a frame puts the body in the 0..100 box, and which way it is turned. The place is the middle of its
 * cross-sections, each weighing its area, since the outline that casts the shadow runs from the front ones to the back
 * ones; the turn is how far the last one slid from the first. Null when it is side on. */
export function bodyPlace(frame: StillFrame): { at: Matrix; turn: string } | null {
  const area = new Map(frame.paths.map((path) => [path[0], path[3]]));
  const sum: Matrix = [0, 0, 0, 0, 0, 0];
  let weight = 0;
  let first: Matrix | null = null;
  let last: Matrix | null = null;
  for (const shape of frame.shapes) {
    if (shape.kind !== "slice" || isMarkSlice(shape)) continue;
    const share = area.get(shape.path) ?? 0;
    weight += share;
    for (let i = 0; i < 6; i++) sum[i]! += shape.matrix[i]! * share;
    first ??= shape.matrix;
    last = shape.matrix;
  }
  if (!weight || !first || !last) return null;
  const middle = ([a, b, c, d, e, f]: Matrix) => [50 * (a + c) + e, 50 * (b + d) + f] as const;
  const [ax, ay] = middle(first);
  const [bx, by] = middle(last);
  return {
    at: mul(frame.root, sum.map((value) => value / weight) as Matrix),
    turn: `${Math.round((bx - ax) / TURN_STEP)},${Math.round((by - ay) / TURN_STEP)}`,
  };
}

/** The bitmaps that hold a shadow, so one left in a skin that casts none is wiped once. */
const shaded = new WeakMap<HTMLCanvasElement, { key: string; at: Matrix }>();

/** Draws the body's shadow where the body is in this frame, or nothing in a skin that casts none. `name` tells the
 * body, its pose and its skin from every other; `outline` is what the skin draws along the face, asked for only when a
 * new shadow is cast. */
export function paintShadow(canvas: HTMLCanvasElement, name: string, frame: StillFrame, box: ShadowBox, ratio: number, outline?: () => Outline | null) {
  const colors = shadowInk(canvas);
  const place = colors && bodyPlace(frame);
  const previous = shaded.get(canvas);
  if (!place && !previous) return;
  const key = place && colors ? `${name}|${place.turn}|${box.size}|${ratio}|${colors.join("|")}` : "";
  // The eyes can change without moving the body. Keep the exact previous pixels in that case.
  if (place && previous?.key === key && place.at.every((value, i) => value === previous.at[i])) return;
  // Chromium can spend more submitting these small copies than sampling the
  // cached picture in software. Prefer a CPU surface for the shadow alone.
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.resetTransform();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!place || !colors) {
    shaded.delete(canvas);
    return;
  }
  let shadow = shadows.get(key);
  if (shadow) shadows.delete(key);
  else {
    const body = surface(box.size);
    paintBitmap(body, frame, "#000", "#000");
    const line = outline?.();
    if (line) strokeOutline(body, line);
    const cast = surface(box.size + 2 * box.edge);
    cast.getContext("2d")?.drawImage(body, box.edge, box.edge);
    shadow = { picture: castShadows(cast, ratio, colors), from: place.at };
    shelved += cast.width * cast.height;
  }
  // the most recent last: the oldest go first when the shelf is full
  shadows.set(key, shadow);
  for (const [old, { picture }] of shadows) {
    if (shelved <= SHELF_PIXELS || old === key) break;
    shadows.delete(old);
    shelved -= picture.width * picture.height;
  }
  const back = inverse(shadow.from);
  if (!back) {
    shaded.delete(canvas);
    return;
  }
  const base = onto(box);
  ctx.setTransform(...mul(mul(base, mul(place.at, back)), inverse(base)!));
  ctx.drawImage(shadow.picture, 0, 0);
  shaded.set(canvas, { key, at: place.at });
}
