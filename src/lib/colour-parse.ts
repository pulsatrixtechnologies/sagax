// Parsing and HSV for the shared colour picker. Hex (3 or 6 digits, with or
// without #) and rgb()/rgba() become a lower-case #rrggbb. The saturation
// area speaks HSV: hue, then saturation across and value down.
import { contrastRatio, parseHex, toHex, toneForSurface, type Rgb } from "./color-contrast";

export const TEXT_CONTRAST = 4.5;

/** A typed hex of 3 or 6 digits is applied after this pause, or at once on Enter. */
export const HEX_APPLY_PAUSE_MS = 400;

const HEX6 = /^#?([0-9a-f]{6})$/i;
const HEX3 = /^#?([0-9a-f]{3})$/i;
const RGB = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/i;

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** A typed colour, or null when the text is not hex or rgb() yet. */
export function parseColourInput(input: string): string | null {
  const text = input.trim();
  const hex6 = HEX6.exec(text);
  if (hex6) return `#${hex6[1]!.toLowerCase()}`;
  const hex3 = HEX3.exec(text);
  if (hex3) return `#${[...hex3[1]!].map((channel) => channel + channel).join("").toLowerCase()}`;
  const rgb = RGB.exec(text);
  if (!rgb) return null;
  const channels = [rgb[1], rgb[2], rgb[3]].map(Number);
  if (channels.some((channel) => channel > 255)) return null;
  return toHex({ r: channels[0]!, g: channels[1]!, b: channels[2]! });
}

export function rgbToHsv(r: number, g: number, b: number): Hsv {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

export function hsvToRgb(h: number, s: number, v: number): Rgb {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return { r: channel(5), g: channel(3), b: channel(1) };
}

export function hsvToHex(h: number, s: number, v: number): string {
  return toHex(hsvToRgb(h, s, v));
}

export function hexToHsv(hex: string): Hsv {
  const { r, g, b } = parseHex(hex);
  return rgbToHsv(r, g, b);
}

export interface ColourReadout {
  tone: string;
  onSurface: number;
  toneOnSurface: number;
  whiteOn: number;
  /** The chip fill: the colour, or that colour deepened until white text clears 4.5:1. */
  chip: string;
  whiteOnChip: number;
  surfaceWarns: boolean;
  whiteWarns: boolean;
}

/**
 * A fill white text can sit on. The colour itself when white already clears
 * 4.5:1, otherwise the same hue deepened with toneForSurface until it does.
 */
export function chipForWhite(hex: string): string {
  const canonical = parseColourInput(hex) ?? hex;
  if (contrastRatio("#ffffff", canonical) >= TEXT_CONTRAST) return canonical;
  return toneForSurface(canonical, "#ffffff", TEXT_CONTRAST);
}

/** How the chosen colour reads: the name tone on the surface, and white on the colour. */
export function colourReadout(hex: string, surface: string): ColourReadout {
  const tone = toneForSurface(hex, surface, TEXT_CONTRAST);
  const onSurface = contrastRatio(hex, surface);
  const toneOnSurface = contrastRatio(tone, surface);
  const whiteOn = contrastRatio("#ffffff", hex);
  const chip = chipForWhite(hex);
  return {
    tone,
    onSurface,
    toneOnSurface,
    whiteOn,
    chip,
    whiteOnChip: contrastRatio("#ffffff", chip),
    surfaceWarns: onSurface < TEXT_CONTRAST,
    whiteWarns: whiteOn < TEXT_CONTRAST,
  };
}

/** One decimal, with a comma in French. */
export function formatRatio(ratio: number, locale: string): string {
  const text = (Math.round(ratio * 10) / 10).toFixed(1);
  return locale.startsWith("fr") ? text.replace(".", ",") : text;
}
