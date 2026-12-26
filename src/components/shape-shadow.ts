// The shadow of a shape that lives in the sidebar, drawn by the shape itself (mascot-shadow.ts, #10188): one picture
// per outline, drawn under the body wherever the body has moved. A breath, a tilt or a step moves the picture; only a
// body turned far enough to show another outline casts a new one.
import type { Matrix } from "open-bot-avatar";
import { isMarkSlice, type StillFrame } from "./shape-avatar";
import { bitmapTransform, paintBitmap, type BitmapBox } from "./shape-bitmap";
import { castShadows, shadowInk, surface } from "./mascot-shadow";

/** A shadow, and where the body stood when it was cast. */
interface Shadow {
  picture: HTMLCanvasElement;
  from: Matrix;
}

/** One shadow per outline, size and skin: a sidebar of bots shares a handful. */
const SHADOWS_MAX = 48;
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

/** How far apart, in the 0..100 box, the body's ends may slide before the turn shows another outline: about half a
 * pixel on a sidebar's mascot. */
const TURN_STEP = 1.2;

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

/** Draws the body's shadow where the body is in this frame, or nothing in a skin that casts none. `name` tells the
 * body and its pose from every other. */
export function paintShadow(ctx: CanvasRenderingContext2D, name: string, frame: StillFrame, box: BitmapBox, ratio: number) {
  const colors = shadowInk(ctx.canvas);
  const place = colors && bodyPlace(frame);
  if (!place) return;
  const key = `${name}|${place.turn}|${box.size}|${ratio}|${colors.join("|")}`;
  let shadow = shadows.get(key);
  if (shadow) shadows.delete(key);
  else {
    const cast = surface(box.size + 2 * box.edge);
    paintBitmap(cast, frame, "#000", "#000", box);
    shadow = { picture: castShadows(cast, ratio, colors), from: place.at };
  }
  // the most recent last: the oldest goes first when the shelf is full
  shadows.set(key, shadow);
  if (shadows.size > SHADOWS_MAX) shadows.delete(shadows.keys().next().value as string);
  const back = inverse(shadow.from);
  if (!back) return;
  const onto = bitmapTransform(box);
  ctx.setTransform(...mul(mul(onto, mul(place.at, back)), inverse(onto)!));
  ctx.drawImage(shadow.picture, 0, 0);
}
