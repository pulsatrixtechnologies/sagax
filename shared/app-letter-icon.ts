// The icon an installed app's entry gets (#6603): the first letter of its
// name on a colour picked from its app id (stable across renames), in the
// template the application icon already uses (APP_ICON_TEMPLATES), drawn by
// the renderer the application icon already uses (src/lib/app-icon-render.ts,
// through src/lib/app-entry-icon.ts): no second image path. The page draws
// and sends the PNGs the way the Appearance icon does; the desktop app
// writes them into the entry (electron/app-launchers.mjs and the Windows
// and Linux launchers). The choices and the letter's canvas are here; the
// drawing needs a canvas and returns null where there is none.
import { type AppIconTemplate } from "./app-icon-template";

/** The plate colours an app's icon can take, dark enough for a white
 * letter: taken from the icon choices' own plates
 * (src/lib/app-icon-choices.ts). */
export const APP_LETTER_ICON_PLATES: readonly (readonly [string, string])[] = Object.freeze([
  ["#3A3842", "#121118"],
  ["#3C6E9E", "#1B3557"],
  ["#2D2545", "#120E1E"],
  ["#40120A", "#110403"],
  ["#0A1A44", "#020818"],
  ["#006666", "#003333"],
  ["#3A3B40", "#1E1F23"],
  ["#22305A", "#0A1024"],
  ["#334433", "#101A10"],
  ["#5A2D55", "#241222"],
].map((plate) => Object.freeze(plate) as readonly [string, string]));

/** FNV-1a over UTF-16 code units: a stable 32 bit hash (any platform, any
 * runtime; not a cryptographic one). Pure. */
export function appLetterIconHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The plate the app's icon takes: one of APP_LETTER_ICON_PLATES, picked by
 * the app id's hash, the same after any rename. Pure. */
export function appLetterIconPlate(id: string): readonly [string, string] {
  return APP_LETTER_ICON_PLATES[appLetterIconHash(id) % APP_LETTER_ICON_PLATES.length];
}

/** The letter the entry shows: the first letter of the name (first code
 * point, whatever the writing), upper case; "?" for a name with none. Pure. */
export function appLetterIconLetter(title: string): string {
  const first = String(title ?? "").trim().match(/\S/u)?.[0] ?? "";
  if (!first) return "?";
  const code = first.codePointAt(0);
  if (code === undefined) return "?";
  return String.fromCodePoint(code).toLocaleUpperCase() || "?";
}

/** How much of the body the letter's box takes. */
export const APP_LETTER_ICON_FILL = 0.5;

/** The letter's own canvas, three times the largest target: drawn once,
 * scaled sharply by the renderer (which smooths at high quality). */
const ART_FACTOR = 3;

/** Draw the letter for one template: the letter as art on its own
 * transparent canvas, in the system font, white. The caller
 * (src/lib/app-entry-icon.ts) hands this to renderAppIcon, which puts the
 * plate behind it. Pure: no file is written. Where no canvas exists (a Node
 * run) it returns null. */
export function appLetterIconArtwork(letter: string, template: AppIconTemplate): { image: CanvasImageSource; width: number; height: number } | null {
  if (typeof OffscreenCanvas !== "function" && typeof document === "undefined") return null;
  const source = Math.max(...template.sizes) * ART_FACTOR;
  const canvas = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(source, source) : document.createElement("canvas");
  canvas.width = source;
  canvas.height = source;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const pixels = (source * 3) / 4;
  context.fillStyle = "#FFFFFF";
  context.font = `600 ${pixels}px -apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(letter, source / 2, source / 2 + pixels * 0.02);
  return { image: canvas as unknown as CanvasImageSource, width: source, height: source };
}