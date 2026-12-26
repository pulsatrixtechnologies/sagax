// The light skins' mascot shadow, blurred once (#10188). styles.css shades a mascot with a `filter`
// (`--mascot-filter`), and a filter around something that moves is blurred again on every frame: the graphics chip
// never rested. This file blurs the same three shadows once, as a picture the drawing then carries with it:
// shape-shadow.ts for the shapes' bitmap, mascot-still-shadow.ts for the characters drawn in SVG.

/** How far the shadow reaches past the drawing, in CSS px: 3px down, then the widest blur three times over. */
export const SHADOW_REACH = 27;

/** `--mascot-filter`'s three drop shadows: CSS px down, CSS px of blur, and the skin's colour. */
export const SHADOW_LAYERS = [
  { drop: 0, blur: 1, color: "--mascot-shadow-color" },
  { drop: 1, blur: 2, color: "--mascot-shadow-color" },
  { drop: 3, blur: 8, color: "--mascot-shadow-wide" },
] as const;

/* ------------------------------------------------------------ the skin */

/** Moves on when the page's skin may have changed, so each mascot reads its colours once per skin. */
let skinTurn = 0;
let watching = false;
const heard = new Set<() => void>();
function watchSkin() {
  if (watching || typeof MutationObserver === "undefined") return;
  watching = true;
  new MutationObserver(() => {
    skinTurn += 1;
    for (const hear of heard) hear();
  }).observe(document.documentElement, { attributes: true });
}

/** Calls back when the skin may have changed; returns how to stop. */
export function onSkinTurn(hear: () => void): () => void {
  watchSkin();
  heard.add(hear);
  return () => { heard.delete(hear); };
}

const inks = new WeakMap<Element, { turn: number; colors: string[] | null }>();
/** The colours of the shadows where this mascot stands; null in a skin, or a place, that casts none. */
export function shadowInk(host: Element): string[] | null {
  watchSkin();
  const known = inks.get(host);
  if (known?.turn === skinTurn) return known.colors;
  const style = getComputedStyle(host);
  const cast = style.getPropertyValue("--mascot-filter").trim();
  const colors = cast && cast !== "none" ? SHADOW_LAYERS.map((layer) => style.getPropertyValue(layer.color).trim()) : null;
  inks.set(host, { turn: skinTurn, colors });
  return colors;
}

/* ---------------------------------------------------------- the picture */

export const surface = (side: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  return canvas;
};

/** The shadows of the drawing on `cast` (which is painted over), alone. Each is cast by the drawing over the shadows
 * before it, as a chain of drop-shadow() does. */
export function castShadows(cast: HTMLCanvasElement, ratio: number, colors: readonly string[]): HTMLCanvasElement {
  const side = cast.width;
  const all = surface(side);
  const castCtx = cast.getContext("2d");
  const allCtx = all.getContext("2d");
  if (!castCtx || !allCtx) return all;
  castCtx.resetTransform();
  // what comes next goes under what is there
  castCtx.globalCompositeOperation = allCtx.globalCompositeOperation = "destination-over";
  SHADOW_LAYERS.forEach(({ drop, blur }, i) => {
    const shade = surface(side);
    const ctx = shade.getContext("2d");
    if (!ctx) return;
    ctx.shadowColor = colors[i]!;
    // a canvas blurs by half its number, a filter by the whole of it
    ctx.shadowBlur = 2 * blur * ratio;
    // the drawing stays off the surface: only its shadow lands on it
    ctx.shadowOffsetX = 2 * side;
    ctx.shadowOffsetY = drop * ratio;
    ctx.drawImage(cast, -2 * side, 0);
    castCtx.drawImage(shade, 0, 0);
    allCtx.drawImage(shade, 0, 0);
  });
  return all;
}
