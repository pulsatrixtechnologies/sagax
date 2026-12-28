// The band a waiting card fades the thread into (#9990). The card floats over
// the transcript and a 48 px band above its top edge blurs and covers what is
// behind it. The band's ground was 75 % opaque, so the quarter it left let the
// blurred thread show through: a blurred strip of the message stayed visible at
// the card's edge, at 390 px in the light and the dark skin, where the last
// bubble of the conversation sits under the band. happy-dom has no layout and
// no paint, so the band's own computed style is read in a real browser, headless,
// on the gallery's real ChatView with a question waiting.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a chrome-headless-shell or Chrome binary). Without one it is skipped with
// a notice; SAGAX_UI_E2E=1 makes the missing browser a failure.
// SAGAX_WAITING_CARD_BAND_OUT keeps a capture of every state.
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping waiting-card band ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;
const outDir = process.env.SAGAX_WAITING_CARD_BAND_OUT ? resolve(root, process.env.SAGAX_WAITING_CARD_BAND_OUT) : "";

const SKINS = [
  { id: "daylight", label: "light" },
  { id: "pulsatrix", label: "dark" },
];
const WIDTH = 390;

/** Questions wait in the conversation by default (#11162); the band belongs to
 * the docked card, so these pages opt into docking. */
const dockQuestions = () => localStorage.setItem("sagax.dockQuestions.v1", "on");

/** The band's own computed style, read in the browser: its ground, its mask and
 * where it sits against the card. */
const band = () => {
  const overlay = document.querySelector<HTMLElement>("[data-composer-waiting-overlay]")!;
  const card = overlay.querySelector<HTMLElement>("[data-pinned-waiting]")!;
  const style = getComputedStyle(overlay, "::before");
  const box = overlay.getBoundingClientRect();
  const cardBox = card.getBoundingClientRect();
  // The colour stops of a computed gradient, in order, each with its position.
  const stops = [...style.maskImage.matchAll(/(?:rgba?|oklab|oklch|hsla?|color)\([^()]*\)(?:\s*[\d.]+%)?/g)]
    .map((match) => ({ color: match[0].replace(/\s*[\d.]+%$/, ""), at: /\s[\d.]+%$/.test(match[0]) ? Number.parseFloat(/([\d.]+)%$/.exec(match[0])![1]!) : null }));
  // The alpha of a computed colour: after a "/", else the comma form's fourth
  // part, else fully opaque.
  const alpha = (color: string) => {
    const inner = color.slice(color.indexOf("(") + 1, -1);
    const slash = inner.lastIndexOf("/");
    if (slash >= 0) return percent(inner.slice(slash + 1).trim());
    const parts = inner.split(",").map((part) => part.trim());
    return parts.length >= 4 ? percent(parts[3]!) : 1;
  };
  const percent = (value: string) => (value.endsWith("%") ? Number.parseFloat(value) / 100 : Number.parseFloat(value));
  return {
    ground: style.backgroundColor,
    groundAlpha: alpha(style.backgroundColor),
    blur: style.backdropFilter,
    height: Number.parseFloat(style.height),
    stops,
    topAlpha: stops.length ? alpha(stops[0]!.color) : Number.NaN,
    bottomAlpha: stops.length ? alpha(stops.at(-1)!.color) : Number.NaN,
    gap: Math.round((box.top - cardBox.top) * 100) / 100,
  };
};

suite("the band a waiting card fades the thread into", () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "waiting-card-band-e2e-"));
  let gallery: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    gallery = await createServer({ root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
    await gallery.listen();
    const address = gallery.httpServer!.address();
    const port = typeof address === "object" && address ? address.port : 0;
    // the real ChatView on a synthetic store, a question waiting on the pinned card
    base = `http://127.0.0.1:${port}/src/gallery/interface-layouts.html?layout=sagax&screen=chat&lang=fr&card=question`;
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
    // a throwaway load: Vite optimizes dependencies on the first visit
    const warm = await browser.newPage();
    await warm.addInitScript(dockQuestions);
    warm.setDefaultTimeout(300_000);
    await warm.goto(`${base}&skin=daylight`, { waitUntil: "load" });
    await warm.waitForSelector("[data-pinned-waiting]").catch(async () => {
      await warm.goto(`${base}&skin=daylight`, { waitUntil: "load" });
      await warm.waitForSelector("[data-pinned-waiting]");
    });
    await warm.close();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await gallery?.close();
    await removeTempDir(cacheDir);
  });

  for (const skin of SKINS) {
    it(`covers the thread outright where it meets the card, and fades toward it, in the ${skin.label} skin at ${WIDTH} px`, async () => {
      const context = await browser!.newContext({ viewport: { width: WIDTH, height: 844 }, deviceScaleFactor: 2, colorScheme: skin.label });
      context.setDefaultTimeout(120_000);
      await context.addInitScript(dockQuestions);
      try {
        const page = await context.newPage();
        await page.goto(`${base}&skin=${skin.id}`, { waitUntil: "load" });
        await page.waitForSelector("[data-pinned-waiting]");
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        if (outDir) {
          mkdirSync(outDir, { recursive: true });
          await page.screenshot({ path: join(outDir, `${skin.label}-${WIDTH}.png`), animations: "disabled" });
        }
        const read = await page.evaluate(band);

        // The band sits right above the card and blurs what is behind it.
        expect(read.gap, "the band no longer meets the card's top edge").toBe(0);
        expect(read.height).toBe(48);
        expect(read.blur).toContain("blur");
        // Its ground is the thread's own colour with nothing left open: a
        // partly transparent ground lets the blurred thread show through as a
        // strip beside the card (#9990).
        expect(read.groundAlpha, `the band's ground is ${read.ground}`).toBe(1);
        // It still fades out toward the thread: nothing of the thread is lost
        // above the band, and the fade runs from the card upward.
        expect(read.topAlpha, "the band no longer fades out toward the thread").toBe(0);
        expect(read.bottomAlpha, "the band no longer meets the card at full strength").toBe(1);
      } finally {
        await context.close();
      }
    }, 240_000);
  }
});