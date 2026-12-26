// The row of pictures under a message (AttachmentGallery.tsx): one height for
// the row, every ordinary picture whole, and no tile too thin to touch (#10174).
import type { CSSProperties } from "react";

/** The row is never taller than the usual thumbnail. */
export const ROW_MAX_PX = 96;
/** No tile is smaller than a finger, either way. */
export const TILE_MIN_PX = 44;
/** A picture longer than this, either way, is cropped around its middle when
 * it shares the row. */
export const EXTREME_RATIO = 3;
const ROW_GAP_PX = 8;
/** The "+N more" tile: its shape, and the room its words need. */
const MORE_RATIO = 3 / 4;
const MORE_MIN_PX = 56;

export const isExtremeRatio = (ratio: number): boolean => ratio > EXTREME_RATIO || ratio < 1 / EXTREME_RATIO;

/** The shape a picture takes in the row, width over height: its own, or a
 * plain 4:3 or 3:4 when a panorama or a long screenshot is cropped. */
export function rowTileRatio(ratio: number): number {
  if (!isExtremeRatio(ratio)) return ratio;
  return ratio > 1 ? 4 / 3 : 3 / 4;
}

/** The row's box and its grid. The columns share the width by shape, down to
 * their minimum, and the height is the one at which each picture fills its
 * column. Both follow the bubble's width in CSS: nothing is measured. */
export function pictureRowStyle(ratios: readonly number[]): { box: CSSProperties; grid: CSSProperties } {
  const slots = [...ratios.map((ratio) => ({ shape: rowTileRatio(ratio), min: TILE_MIN_PX })), { shape: MORE_RATIO, min: MORE_MIN_PX }];
  const gaps = (slots.length - 1) * ROW_GAP_PX;
  // the slots that reach their minimum first give their room up first
  const order = [...slots].sort((a, b) => b.min / b.shape - a.min / a.shape);
  const heights = order.map((_slot, held) => {
    const taken = gaps + order.slice(0, held).reduce((sum, { min }) => sum + min, 0);
    const shapes = order.slice(held).reduce((sum, { shape }) => sum + shape, 0);
    return `(100cqw - ${taken}px) / ${shapes.toFixed(3)}`;
  });
  return {
    box: {
      // its own width, so a short caption does not make the bubble, and the pictures, small
      width: Math.round(slots.reduce((sum, { shape, min }) => sum + Math.max(min, shape * ROW_MAX_PX), gaps)),
      maxWidth: "100%",
      containerType: "inline-size",
    },
    grid: {
      display: "grid",
      gap: ROW_GAP_PX,
      gridTemplateColumns: slots.map(({ shape, min }) => `minmax(${min}px, ${shape.toFixed(3)}fr)`).join(" "),
      gridAutoRows: `max(${TILE_MIN_PX}px, min(${ROW_MAX_PX}px, ${heights.join(", ")}))`,
    },
  };
}

/** The shape of a picture not read yet, or that will not load. */
export const UNKNOWN_RATIO = 4 / 3;

// a message scrolled back into view lays its row out right the first time
const known = new Map<string, number>();
export const knownRatio = (src: string): number | undefined => known.get(src);
export function rememberRatio(src: string, ratio: number): void {
  if (known.size > 500) known.clear();
  known.set(src, ratio);
}
