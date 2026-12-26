// A waiting approval card must not change copy between frames while the
// conversation rests (#10158). At the largest text size the root is zoomed,
// so a measured rectangle reports visual pixels while scroll offsets stay in
// the pane's own: while the room kept for the card mixed the two, the room
// grew with the copy on screen and the choice between the thread's card and
// the copy over the composer flipped on the next frame. This sweeps every
// third scroll position from 0 to 420 px above the end at that text size,
// watches the card rest for eight frames at each, and counts the positions
// where its copy changes more than once. The sweep finds the defect on the
// code before #10379 and reads zero on this one.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a chrome-headless-shell or Chrome binary). Without one it is skipped with
// a notice; SAGAX_UI_E2E=1 makes the missing browser a failure.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";

const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping approval flicker ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

// The two windows the defect was measured in (#10158): desktop English and
// phone French. The card is the gallery's closed waiting approval.
const WINDOWS = [
  { name: "desktop", width: 1440, height: 900, lang: "en" },
  { name: "phone", width: 390, height: 844, lang: "fr" },
];
const STEP = 3;
const TOP = 420;
const FRAMES = 8;
const PANE = "[data-transcript-viewport]";

/** The card's copy at this frame: the one drawn in the thread (1), the one
 * withdrawn because the copy over the composer draws it (2), or no card
 * (3). Both copies carry the same marker, so what counts is which is drawn. */
function cardCopyState(): number {
  const cards = document.querySelectorAll<HTMLElement>("[data-inline-approval]");
  let drawn = 3;
  let seen = 0;
  for (const card of cards) {
    if (card.style.visibility === "hidden") continue;
    seen++;
    drawn = 1;
  }
  return seen > 1 ? 2 : drawn;
}

suite("the waiting approval card rests at the largest text size (#10158)", () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "approval-flicker-e2e-"));
  let gallery: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    gallery = await createServer({ root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
    await gallery.listen();
    const address = gallery.httpServer!.address();
    const port = typeof address === "object" && address ? address.port : 0;
    base = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
    // a throwaway load: Vite optimizes dependencies on the first visit
    const warm = await browser.newPage();
    warm.setDefaultTimeout(300_000);
    await warm.goto(`${base}/src/gallery/interface-layouts.html?card=approval&lang=en`, { waitUntil: "load" });
    await warm.waitForSelector(PANE).catch(async () => {
      await warm.goto(`${base}/src/gallery/interface-layouts.html?card=approval&lang=en`, { waitUntil: "load" });
      await warm.waitForSelector(PANE);
    });
    await warm.close();
  }, 600_000);

  afterAll(async () => {
    try { await browser?.close(); } finally { await gallery?.close(); await removeTempDir(cacheDir); }
  });

  for (const window of WINDOWS) {
    it(`${window.name} ${window.lang}: every third position 0..${TOP} px above the end holds one copy`, async () => {
      const page = await browser!.newPage({ viewport: { width: window.width, height: window.height } });
      // The largest text size, as Settings > Appearance writes it (#8718):
      // styles.css zooms the root at data-text-size="xlarge". A plain skin,
      // so no theme scales the text its own way, and a plain browser, so the
      // stylesheet's zoom is what the page runs at.
      await page.addInitScript(() => {
        try { localStorage.setItem("sagax.a11y.textSize.v1", "xlarge"); } catch { /* a private window */ }
      });
      await page.route("**/{api,v1}/**", (route) => route.abort());
      await page.goto(`${base}/src/gallery/interface-layouts.html?card=approval&lang=${window.lang}&skin=sagax-light`, { waitUntil: "load" });
      await page.evaluate(() => document.documentElement.setAttribute("data-text-size", "xlarge"));
      const viewport = page.locator(PANE).first();
      await viewport.waitFor();
      const zoom = await page.evaluate(() => Number(getComputedStyle(document.documentElement).zoom));
      expect(zoom).toBeGreaterThan(1);

      const sample = () => page.evaluate(cardCopyState);
      // The reader stays put: eight frames, the copy each one.
      const restingFrames = async () => {
        const states: number[] = [];
        for (let frame = 0; frame < FRAMES; frame++) {
          states.push(await sample());
          await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
        }
        return states;
      };
      const restAt = async (top: number) => {
        await viewport.evaluate((node, value) => { node.scrollTop = value; }, top);
        return restingFrames();
      };

      // Settle at the end of the conversation, then walk up.
      const range = Math.min(TOP, await viewport.evaluate((node) => node.scrollHeight - node.clientHeight));
      await restAt(range);
      const settled = await sample();
      expect(settled).toBeLessThan(3);

      const flickering: number[] = [];
      let measured = 0;
      for (let top = range; top >= 0; top -= STEP) {
        const states = await restAt(top);
        measured++;
        // A position flickers when the copy changes more than once over the
        // frames at rest: one flip is the pane catching up, a flicker is the
        // card moving between its two copies.
        let changes = 0;
        for (let frame = 1; frame < states.length; frame++) if (states[frame] !== states[frame - 1]) changes++;
        if (changes > 1) flickering.push(top);
      }

      expect(flickering, `${window.name} ${window.lang} flickers at ${flickering.join(", ")} px above the end`).toEqual([]);
      expect(measured).toBeGreaterThan(0);
      await page.close();
    }, 300_000);
  }
});