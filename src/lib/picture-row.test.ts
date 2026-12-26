// The row of pictures under a message, laid out as CSS does it (#10174).
import { describe, expect, it } from "vitest";

import { isExtremeRatio, pictureRowStyle, ROW_MAX_PX, rowTileRatio, TILE_MIN_PX } from "./picture-row";

/** The row in a bubble of this width: its height, and each tile's width. */
function layOut(ratios: readonly number[], room: number): { height: number; widths: number[] } {
  const { box, grid } = pictureRowStyle(ratios);
  const width = Math.min(room, Number(box.width));
  const [, floor, cap, list] = /^max\((\d+)px, min\((\d+)px, (.*)\)\)$/.exec(String(grid.gridAutoRows))!;
  const heights = [...list!.matchAll(/\(100cqw - (\d+)px\) \/ ([\d.]+)/g)].map(([, taken, shapes]) => (width - Number(taken)) / Number(shapes));
  const tracks = [...String(grid.gridTemplateColumns).matchAll(/minmax\((\d+)px, ([\d.]+)fr\)/g)].map(([, min, share]) => ({ min: Number(min), share: Number(share) }));
  // CSS grid: a track under its minimum is held there, and the others share the rest
  const held = new Set<number>();
  for (;;) {
    const free = width - Number(grid.gap) * (tracks.length - 1) - tracks.reduce((sum, track, at) => sum + (held.has(at) ? track.min : 0), 0);
    const unit = free / tracks.reduce((sum, track, at) => sum + (held.has(at) ? 0 : track.share), 0);
    const short = tracks.findIndex((track, at) => !held.has(at) && track.share * unit < track.min);
    if (short < 0) return { height: Math.max(Number(floor), Math.min(Number(cap), ...heights)), widths: tracks.map((track, at) => (held.has(at) ? track.min : track.share * unit)) };
    held.add(short);
  }
}

const SETS = {
  ordinary: [16 / 9, 9 / 16, 1],
  tall: [9 / 16, 9 / 16, 9 / 16],
  wide: [16 / 9, 16 / 9, 16 / 9],
  screenshots: [0.1, 0.1, 16 / 9],
  panorama: [10, 9 / 16, 16 / 9],
  edges: [3, 1 / 3, 2.9],
};
// the room in a bubble at 320, 390 and 1440 px
const ROOMS = [264, 336, 700];

describe("a row of pictures", () => {
  it.each(Object.entries(SETS).flatMap(([name, ratios]) => ROOMS.map((room) => [name, room, ratios] as const)))("%s in %i px: every tile a finger wide, none taller than the usual thumbnail", (_name, room, ratios) => {
    const { height, widths } = layOut(ratios, room);
    expect(height).toBeGreaterThanOrEqual(TILE_MIN_PX);
    expect(height).toBeLessThanOrEqual(ROW_MAX_PX);
    for (const width of widths) expect(width).toBeGreaterThanOrEqual(TILE_MIN_PX - 0.01);
    expect(widths.reduce((sum, width) => sum + width, 24)).toBeLessThanOrEqual(room + 0.01);
  });

  it("gives an ordinary picture its whole shape: its column is never narrower than the height asks, down to the smallest row", () => {
    for (const room of ROOMS) for (const ratios of [SETS.ordinary, SETS.tall]) {
      const { height, widths } = layOut(ratios, room);
      ratios.forEach((ratio, at) => expect(widths[at]!).toBeGreaterThanOrEqual(ratio * height - 0.1));
    }
  });

  it("uses the usual height when there is room for it", () => {
    expect(layOut(SETS.ordinary, 700).height).toBeCloseTo(ROW_MAX_PX, 0);
  });

  it("crops only past three to one, to a plain shape", () => {
    expect(rowTileRatio(9 / 16)).toBe(9 / 16);
    expect(rowTileRatio(2.86)).toBe(2.86);
    expect([rowTileRatio(10), rowTileRatio(0.1)]).toEqual([4 / 3, 3 / 4]);
    expect([3, 1 / 3, 3.01, 0.33].map(isExtremeRatio)).toEqual([false, false, true, true]);
  });
});
