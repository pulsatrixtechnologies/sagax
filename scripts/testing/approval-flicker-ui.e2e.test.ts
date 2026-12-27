// At maximum text size the waiting card used to alternate between the thread
// and the composer at rest (#10158). Follow the gallery message across both.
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

suite("the waiting approval card rests at the largest text size (#10158)", () => {
  let cacheDir: string | undefined;
  let gallery: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), "approval-flicker-e2e-"));
    gallery = await createServer({ root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
    await gallery.listen();
    const address = gallery.httpServer!.address();
    const port = typeof address === "object" && address ? address.port : 0;
    base = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
  }, 60_000);

  afterAll(async () => {
    try {
      await browser?.close();
    } finally {
      try {
        await gallery?.close();
      } finally {
        if (cacheDir) await removeTempDir(cacheDir);
      }
    }
  });

  for (const window of WINDOWS) {
    it(`${window.name} ${window.lang}: every third reachable position 0..${TOP} px above the end holds one copy`, async () => {
      const page = await browser!.newPage({ viewport: { width: window.width, height: window.height } });
      // The largest text size, as Settings > Appearance writes it (#8718):
      // styles.css zooms the root at data-text-size="xlarge". A plain skin,
      // so no theme scales the text its own way, and a plain browser, so the
      // stylesheet's zoom is what the page runs at.
      await page.addInitScript(() => {
        try { localStorage.setItem("sagax.a11y.textSize.v1", "xlarge"); } catch { /* a private window */ }
      });
      await page.route("**/{api,v1}/**", (route) => route.abort());
      const viewport = page.locator(PANE).first();
      const openGallery = async () => {
        await page.goto(`${base}/src/gallery/interface-layouts.html?card=approval&lang=${window.lang}&skin=sagax-light`);
        await viewport.waitFor();
        await page.evaluate(() => document.documentElement.setAttribute("data-text-size", "xlarge"));
        await page.locator('[data-inline-approval="a-write"]').first().waitFor({ state: "attached" });
      };
      try {
        // Vite can reload the first page as it finishes optimizing dependencies.
        try {
          await openGallery();
        } catch (first) {
          if (!(first instanceof Error && first.message.includes("Execution context was destroyed"))) throw first;
          try {
            await openGallery();
          } catch (second) {
            throw new AggregateError([first, second], "Gallery failed to start after reload");
          }
        }

        const { zoom, maxScroll, samples } = await viewport.evaluate(async (pane, { step, limit, frames }) => {
          await document.fonts.ready;
          const zoom = Number(getComputedStyle(document.documentElement).zoom);
          const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          const samples = [];
          pane.scrollTop = pane.scrollHeight;
          await nextFrame();
          await nextFrame();
          // Mounting the floating copy adds space below the log. Keep the
          // original bottom as the reference so the sweep never jumps back.
          const maxScroll = pane.scrollHeight - pane.clientHeight;
          for (let distance = 0; distance <= Math.min(limit, maxScroll); distance += step) {
            pane.scrollTop = maxScroll - distance;
            // Dispatch scroll before sampling so the layout observer can schedule its frame.
            await nextFrame();
            for (let frame = 0; frame < frames; frame++) {
              await nextFrame();
              const visible = [];
              for (const card of document.querySelectorAll<HTMLElement>('[data-inline-approval="a-write"]')) {
                const rect = card.getBoundingClientRect();
                if (!card.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
                    !rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight ||
                    rect.right <= 0 || rect.left >= innerWidth) continue;
                visible.push(card.closest("[data-approval-fallback]") ? "floating" : "thread");
              }
              samples.push({ distance, frame, top: pane.scrollTop,
                copy: visible.join("+") || "missing" });
            }
          }
          return { zoom, maxScroll, samples };
        }, { step: STEP, limit: TOP, frames: FRAMES });

        expect(zoom).toBe(1.25);
        const count = Math.floor(Math.min(TOP, maxScroll) / STEP) + 1;
        expect(samples).toHaveLength(count * FRAMES);
        const positions = new Set<number>();
        const copies = new Set<string>();
        for (const [index, sample] of samples.entries()) {
          const { top, distance, frame, copy } = sample;
          const previous = samples[index - 1];
          const where = `a-write at ${distance}px above end, scrollTop=${top}, max=${maxScroll}, frame=${frame}`;
          if (copy !== "thread" && copy !== "floating") throw new Error(`${copy}: ${where}`);
          // The dimensions are rounded independently and zoom allows fractional offsets.
          if (Math.abs(maxScroll - top - distance) > 1) throw new Error(`Missed position: ${where}`);
          if (frame && top !== previous.top) throw new Error(`Scroll moved from ${previous.top}: ${where}`);
          if (previous?.top === top && previous.copy !== copy) {
            throw new Error(`${previous.copy} -> ${copy}: ${where}`);
          }
          positions.add(top);
          copies.add(copy);
        }
        expect(positions.size).toBe(count);
        expect(copies).toEqual(new Set(["thread", "floating"]));
      } finally {
        await page.close();
      }
    }, 120_000);
  }
});
