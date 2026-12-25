/** A rectangle in viewport coordinates. */
export type SurfaceBox = { top: number; right: number; bottom: number; left: number };

/** Room kept between a message and the top edge of the floating approval
 * surface, so the edge sits in the gap instead of on the glyphs. */
export const SURFACE_TEXT_GAP = 8;

/** The most the surface may grow downward, over the gap above the field. */
export const MAX_DROP = 72;

function overlaps(text: SurfaceBox, top: number, bottom: number, left: number, right: number) {
  return text.top < bottom && text.bottom > top && text.left < right && text.right > left;
}

function fullyInside(text: SurfaceBox, top: number, bottom: number, left: number, right: number) {
  return text.top >= top - 0.5 && text.bottom <= bottom + 0.5 && text.left >= left - 0.5 && text.right <= right + 0.5;
}

/** A line the surface can cover across. A hair of overflow still counts:
 * the bubble and the card share an edge, and a subpixel must not cancel
 * the lift. A line that truly sticks out the side is left alone. */
function spansWidth(text: SurfaceBox, left: number, right: number) {
  const width = text.right - text.left;
  const overlap = Math.min(text.right, right) - Math.max(text.left, left);
  return width > 0 && overlap >= width - 8;
}

/** How far the opaque surface must extend below its content so a message it
 * already meets does not continue past the bottom edge. The edge stops in
 * the gap under that line. `limit` keeps the paint above the field. Zero
 * when nothing sticks out. The transcript is not moved. */
export function surfaceDropClearOfText(
  content: SurfaceBox,
  texts: readonly SurfaceBox[],
  gap = SURFACE_TEXT_GAP,
  limit = MAX_DROP,
): number {
  if (content.bottom - content.top <= 0 || content.right - content.left <= 0) return 0;
  let bottom = content.bottom;
  const passes = texts.length + 1;
  for (let pass = 0; pass < passes; pass += 1) {
    let next = bottom;
    for (const text of texts) {
      if (text.bottom - text.top <= 0 || text.right - text.left <= 0) continue;
      if (!spansWidth(text, content.left, content.right)) continue;
      if (!overlaps(text, content.top, next, content.left, content.right)) continue;
      if (fullyInside(text, content.top, next, content.left, content.right)) continue;
      if (text.bottom + gap > next) next = text.bottom + gap;
    }
    if (next === bottom) break;
    bottom = next;
  }
  return Math.min(limit, MAX_DROP, Math.max(0, Math.round(bottom - content.bottom)));
}

/** True when a message is partly behind the surface: some of it shows beside
 * or across the edge, instead of sitting fully behind the opaque layer or
 * fully clear of it. */
export function textCutBySurface(text: SurfaceBox, surface: SurfaceBox) {
  if (text.bottom - text.top <= 0 || text.right - text.left <= 0) return false;
  if (!overlaps(text, surface.top, surface.bottom, surface.left, surface.right)) return false;
  return !fullyInside(text, surface.top, surface.bottom, surface.left, surface.right);
}
