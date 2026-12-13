/** A rendered diagram can be saved as a vector file only while that drawing
 * still matches the source on screen. A missing drawing, or a drawing of an
 * older source, is not saved. */
export function diagramIsSaveable(svg: string | null, svgCode: string | null, code: string): boolean {
  return Boolean(svg) && svgCode !== null && svgCode === code;
}
