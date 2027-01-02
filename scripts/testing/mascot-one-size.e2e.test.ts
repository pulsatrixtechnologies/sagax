// The one mascot size rule (M-20261129-041, shared/mascot-ink.ts), measured in
// a real browser at a device pixel ratio of 2, headless: in the same box, a
// character, a bot's own picture and a shape show a silhouette of the same
// size, within 2 %, where the owner looked (the sidebar's pinned tile, a 60 px
// box that fills, and a bot page's hero, a 160 px box), and the silhouette is
// centred on the same point.
//
// A silhouette is what the drawing adds to its box: the box's region is shot
// with the mascot shown and with it hidden, and the pixels that moved are its
// drawing (a difference, not an alpha channel, so nothing behind can fake it).
// The skin's soft drop shadow is turned off, as the dark skin already does: a
// glow is not the body. The silhouette's size is its larger side, so every
// type fits the same square box.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a chrome-headless-shell or Chrome binary). Without one it is skipped with
// a notice; SAGAX_UI_E2E=1 makes the missing browser a failure.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping mascot-one-size ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

const SHAPE = "shape-circle";
const TYPES = [SHAPE, "owl", "crab", "trombi", "bunbu", "shiba", "grump", "ogre", "frog", "picture-circle"];
/** The two boxes the owner pointed at: the sidebar's pinned tile (it fills) and a bot page's hero. */
const BOXES = [
  { size: 60, fill: true },
  { size: 160, fill: false },
];
/** Same size within 2 %; the centre within 3 % of the box. */
const SIZE_TOLERANCE = 0.02;
const CENTRE_TOLERANCE = 0.03;

interface Ink { w: number; h: number; cx: number; cy: number }

/** The box of the pixels a drawing adds to `clip`, in CSS px, from the two shots' PNGs. */
const diffBox = async ({ a, b }: { a: string; b: string }) => {
  const load = async (base64: string) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0);
    return { data: context.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
  };
  const [first, second] = [await load(a), await load(b)];
  const width = Math.min(first.width, second.width);
  const height = Math.min(first.height, second.height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const score = Math.abs(first.data[i]! - second.data[i]!) + Math.abs(first.data[i + 1]! - second.data[i + 1]!) + Math.abs(first.data[i + 2]! - second.data[i + 2]!) + Math.abs(first.data[i + 3]! - second.data[i + 3]!);
      if (score < 40) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX) return null;
  return { pixels: width, minX, minY, maxX: maxX + 1, maxY: maxY + 1 };
};

/** One framed mascot's silhouette, as shares of its box: its width, its height and its centre from the box's corner. */
async function inkOf(page: Page, type: string, size: number): Promise<Ink | null> {
  const selector = `[data-mascot-type="${type}"][data-mascot-size="${size}"] > span`;
  await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: "center", inline: "center" }), selector);
  // the painted art (the Shiba's HD art, loaded once on screen; a bot's picture) drawn, not its stand-in
  await page.waitForFunction((sel) => [...document.querySelectorAll(`${sel} [data-hd]`)].every((el) => el.getAttribute("data-hd") !== "loading"), selector);
  // a decode is given a moment: a lazy picture that never loads never settles it
  await page.evaluate(async (sel) => {
    const settle = (image: HTMLImageElement) => Promise.race([image.decode().catch(() => null), new Promise((done) => setTimeout(done, 2000))]);
    await Promise.all([...document.querySelectorAll<HTMLImageElement>(`${sel} img`)].map(settle));
  }, selector);
  await page.waitForTimeout(300);
  const box = await page.evaluate((sel) => {
    const rect = document.querySelector(sel)!.getBoundingClientRect();
    return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
  }, selector);
  // the frame is three times the box: room for a drawing larger than its box, and no neighbour in it
  const clip = { x: Math.round(box.x - box.w), y: Math.round(box.y - box.h), width: Math.round(box.w * 3), height: Math.round(box.h * 3) };
  const shown = await page.screenshot({ clip, animations: "disabled" });
  await page.evaluate((sel) => { document.querySelector<HTMLElement>(sel)!.style.visibility = "hidden"; }, selector);
  const blank = await page.screenshot({ clip, animations: "disabled" });
  await page.evaluate((sel) => { document.querySelector<HTMLElement>(sel)!.style.visibility = ""; }, selector);
  const found = await page.evaluate(diffBox, { a: shown.toString("base64"), b: blank.toString("base64") });
  if (!found) return null;
  const css = (n: number) => (n * clip.width) / found.pixels;
  const left = clip.x + css(found.minX) - box.x;
  const top = clip.y + css(found.minY) - box.y;
  const w = css(found.maxX - found.minX);
  const h = css(found.maxY - found.minY);
  return { w: w / box.w, h: h / box.h, cx: (left + w / 2) / box.w, cy: (top + h / 2) / box.h };
}

suite("every mascot type shows the same silhouette in the same box", () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "mascot-one-size-e2e-"));
  let gallery: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  async function measure(fill: boolean, size: number): Promise<Map<string, Ink | null>> {
    const context = await browser!.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2 });
    context.setDefaultTimeout(120_000);
    try {
      const page = await context.newPage();
      await page.goto(`${base}&sizes=${size}&only=${TYPES.join(",")}${fill ? "&fill=1" : ""}`, { waitUntil: "load" });
      await page.waitForSelector("[data-mascot-frame] svg");
      // the soft drop shadow off: it is glow, not the body
      await page.evaluate(() => document.documentElement.style.setProperty("--mascot-filter", "none"));
      // The owl paints its shadow on a separate layer, outside the filter.
      await page.addStyleTag({ content: "[data-owl-shadow] { display: none !important; }" });
      await page.waitForTimeout(1000);
      const out = new Map<string, Ink | null>();
      for (const type of TYPES) out.set(type, await inkOf(page, type, size));
      return out;
    } finally {
      await context.close();
    }
  }

  beforeAll(async () => {
    gallery = await createServer({ root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
    await gallery.listen();
    const address = gallery.httpServer!.address();
    const port = typeof address === "object" && address ? address.port : 0;
    base = `http://127.0.0.1:${port}/src/gallery/mascot-sizes.html?skin=pulsatrix-light&lang=en&still=1`;
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
    // a throwaway load: Vite optimizes dependencies on the first visit
    const warm = await browser.newPage();
    warm.setDefaultTimeout(300_000);
    await warm.goto(`${base}&sizes=60&only=${TYPES.join(",")}`, { waitUntil: "load" });
    await warm.waitForSelector("[data-mascot-frame] svg");
    await warm.waitForTimeout(2500);
    await warm.close();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await gallery?.close();
    await removeTempDir(cacheDir);
  });

  for (const { size, fill } of BOXES) {
    it(`gives a character, a picture and a shape the same silhouette in a ${size} px box${fill ? " that fills" : ""}`, async () => {
      const inks = await measure(fill, size);
      const shape = inks.get(SHAPE);
      expect(shape, SHAPE).toBeTruthy();
      const reference = Math.max(shape!.w, shape!.h);
      for (const type of TYPES) {
        if (type === SHAPE) continue;
        const ink = inks.get(type);
        expect.soft(ink, type).toBeTruthy();
        if (!ink) continue;
        const span = Math.max(ink.w, ink.h);
        expect.soft(Math.abs(span / reference - 1), `${type} at ${size}px: ${span.toFixed(3)} of the box, the shape ${reference.toFixed(3)}`).toBeLessThanOrEqual(SIZE_TOLERANCE);
        expect.soft(Math.abs(ink.cx - shape!.cx), `${type} at ${size}px: centre across`).toBeLessThanOrEqual(CENTRE_TOLERANCE);
        expect.soft(Math.abs(ink.cy - shape!.cy), `${type} at ${size}px: centre down`).toBeLessThanOrEqual(CENTRE_TOLERANCE);
      }
    }, 240_000);
  }
});
