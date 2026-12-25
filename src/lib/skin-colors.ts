// The skin's own colours as plain numbers, for the drawings that cannot read a
// CSS variable: Mermaid computes shades from hex values, and a chart must know
// that two of the skin's inks are far enough apart to tell two series (#10173).
import { CHART_PALETTE } from "./chart-palette";

export type Rgb = readonly [number, number, number];

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
let canvas: CanvasRenderingContext2D | null | undefined;

/** Any CSS colour as red, green, blue and alpha; null when it is none. */
function parseColor(value: string): [number, number, number, number] | null {
  const hex = HEX.exec(value)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const part = (at: number) => Number.parseInt(full.slice(at, at + 2), 16);
    return [part(0), part(2), part(4), full.length === 8 ? part(6) / 255 : 1];
  }
  if (!value || (typeof CSS !== "undefined" && CSS.supports && !CSS.supports("color", value))) return null;
  // color-mix(), rgb(), oklch(): the browser paints one pixel of it
  canvas ??= document.createElement("canvas").getContext?.("2d", { willReadFrequently: true }) ?? null;
  if (!canvas?.getImageData) return null;
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillStyle = value;
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!, a! / 255];
}

export function mixColors(color: Rgb, other: Rgb, share: number): Rgb {
  return [0, 1, 2].map((at) => Math.round(color[at]! * share + other[at]! * (1 - share))) as unknown as Rgb;
}

export function toHex(color: Rgb): string {
  return `#${color.map((part) => Math.max(0, Math.min(255, part)).toString(16).padStart(2, "0")).join("")}`;
}

/** Reads the skin's tokens where an element sits, laid over `ground` when one is translucent. */
export function skinReader(element: Element): (name: string, ground?: Rgb) => Rgb | null {
  const style = window.getComputedStyle(element);
  return (name, ground = [255, 255, 255]) => {
    const parsed = parseColor(style.getPropertyValue(name).trim());
    if (!parsed) return null;
    const [r, g, b, a] = parsed;
    return a >= 1 ? [r, g, b] : mixColors([r, g, b], ground, a);
  };
}

function oklab([r, g, b]: Rgb): [number, number, number] {
  const [lr, lg, lb] = [r, g, b].map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459945 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** How far apart two colours look (OKLab, 0 to about 1). */
export function colorDistance(a: Rgb, b: Rgb): number {
  const [first, second] = [oklab(a), oklab(b)];
  return Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2]);
}

/** Two series closer than this are hard to tell on a small line. */
export const SERIES_MIN_DISTANCE = 0.13;

/** The skin's chart colours, in the order an HTML widget names them
 * (--chart-1 to --chart-5 in widget-kit.ts), each softened by the shared hue
 * of its slot since these inks are made for text. */
const CHART_SLOTS: ReadonlyArray<{ token: string; hue: number }> = [
  { token: "--color-unread", hue: -1 },
  { token: "--color-warning", hue: 3 },
  { token: "--color-success", hue: 2 },
  { token: "--identity-purple", hue: 6 },
  { token: "--color-danger", hue: 7 },
];

/** Eight colours for a chart's series in this skin: the skin's own first, then
 * the shared hues, never two that look alike. */
export function skinChartColors(read: ReturnType<typeof skinReader>, scheme: "light" | "dark"): string[] {
  const shared = CHART_PALETTE[scheme].map((hex) => parseColor(hex)!.slice(0, 3) as unknown as Rgb);
  const own = CHART_SLOTS.flatMap(({ token, hue }) => {
    const color = read(token);
    return color ? [hue < 0 ? color : mixColors(color, shared[hue]!, 0.5)] : [];
  });
  if (!own.length) return [...CHART_PALETTE[scheme]];
  const kept: Rgb[] = [];
  for (const color of [...own, ...shared]) {
    if (kept.length < shared.length && kept.every((other) => colorDistance(color, other) >= SERIES_MIN_DISTANCE)) kept.push(color);
  }
  // a skin whose inks sit close leaves fewer: the shared hues close the list
  for (const color of shared) if (kept.length < shared.length && !kept.includes(color)) kept.push(color);
  return kept.map(toHex);
}
