import { expect, it } from "vitest";
import { coverageBounds, silhouetteCoverage } from "./tray-silhouette";

const SIDE = 40;
type Rgb = [number, number, number];
type Box = { x: number; y: number; w: number; h: number; color: Rgb };

function picture(...boxes: Box[]) {
  const rgba = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (const { x, y, w, h, color } of boxes) {
    for (let py = y; py < y + h; py += 1) for (let px = x; px < x + w; px += 1) rgba.set([...color, 255], (py * SIDE + px) * 4);
  }
  const coverage = silhouetteCoverage(rgba, SIDE, SIDE);
  return { coverage, at: (x: number, y: number) => coverage[y * SIDE + x] };
}
const BLUE: Rgb = [55, 125, 230];
const BLACK: Rgb = [20, 22, 28];
const WHITE: Rgb = [245, 245, 245];

it.each([["a coloured", BLUE, BLACK], ["a white", WHITE, BLACK], ["a black", BLACK, WHITE]] as const)("%s body is one solid shape with its eyes open", (_, body, eyes) => {
  const { coverage, at } = picture(
    { x: 5, y: 8, w: 30, h: 24, color: body },
    { x: 12, y: 16, w: 3, h: 8, color: eyes },
    { x: 22, y: 16, w: 3, h: 8, color: eyes },
  );
  expect(at(6, 9)).toBe(255);
  expect(at(18, 20)).toBe(255);
  expect(at(13, 20)).toBe(0);
  expect(at(23, 20)).toBe(0);
  expect(at(2, 2)).toBe(0);
  expect(coverageBounds(coverage, SIDE, SIDE)).toEqual({ x: 5, y: 8, width: 30, height: 24 });
});

it("keeps a heavy outline in the shape, opens a whole eye and ignores a speck", () => {
  const { at } = picture(
    { x: 2, y: 2, w: 36, h: 36, color: BLACK },
    { x: 7, y: 7, w: 26, h: 26, color: BLUE },
    { x: 12, y: 12, w: 8, h: 8, color: BLACK },
    { x: 14, y: 14, w: 4, h: 4, color: WHITE },
    { x: 28, y: 28, w: 1, h: 1, color: BLACK },
  );
  expect(at(3, 3)).toBe(255);
  expect(at(12, 12)).toBe(0);
  expect(at(15, 15)).toBe(0);
  expect(at(28, 28)).toBe(255);
});

it("an empty picture has no bounds", () => {
  expect(coverageBounds(picture().coverage, SIDE, SIDE)).toBeNull();
});
