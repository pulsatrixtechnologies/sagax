// The sidebar's shape mascots are sharp and alive (#5404), in a real browser
// at a device pixel ratio of 2 (a Retina screen), headless, on the gallery's
// shell (every name synthetic): a pinned tile and thirty rows of bots in the
// Fluffy material.
//   - sharpness: the canvas the engine paints holds as many pixels as the
//     screen shows it over. It used to be enlarged 1.6 times by a CSS
//     transform the engine could not see: 104 pixels over 166.
//   - motion: a mascot's drawing changes while one watches; under reduced
//     motion it does not.
//   - seats (shape-alive.ts): in a window of the usual height (860 and
//     1000 px), the account menu closed as it is once a bot is opened, every
//     mascot on screen lives at every look; in one tall enough to show the
//     thirty, no more live than the page has seats, the pinned tile at every
//     turn; none lives off screen, nor in a closed drawer.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a chrome-headless-shell or Chrome binary). Without one it is skipped with
// a notice; SAGAX_UI_E2E=1 makes the missing browser a failure.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";
import { ALIVE_SEATS } from "../../src/components/shape-alive.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping sidebar-mascot-quality ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

const TILE = "button:has([data-sidebar-tile-labels])";
const ROW = "[data-sidebar-bot-row]";

/** A mascot's canvas: the size it is shown at (transforms included), the pixels it holds, and any enlargement between the two. */
const readCanvas = (selector: string) => {
  const canvas = document.querySelector<HTMLCanvasElement>(`${selector} .shape-mascot canvas`);
  if (!canvas) return null;
  const shown = canvas.getBoundingClientRect().width;
  return { shown, laidOut: canvas.offsetWidth, pixels: canvas.width, needed: shown * window.devicePixelRatio, ratio: canvas.width / (shown * window.devicePixelRatio) };
};

suite("the sidebar's shape mascots are sharp and alive", () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "sidebar-mascot-e2e-"));
  let gallery: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let url = "";
  let webgl2 = false;

  async function open(options: { width?: number; height?: number; reducedMotion?: "reduce" | "no-preference"; painted?: boolean } = {}): Promise<{ context: BrowserContext; page: Page }> {
    const start = Date.now();
    const context = await browser!.newContext({ viewport: { width: options.width ?? 1280, height: options.height ?? 860 }, deviceScaleFactor: 2, reducedMotion: options.reducedMotion ?? "no-preference" });
    context.setDefaultTimeout(120_000);
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector(`${TILE} .shape-mascot`);
    if (webgl2 && options.painted !== false) {
      if (options.reducedMotion === "reduce") {
        await page.waitForFunction(([tile, row]) => [tile, row].every((selector) =>
          (document.querySelector<HTMLImageElement>(`${selector} .shape-mascot [data-shape-material-still] img`)?.naturalWidth ?? 0) > 1), [TILE, ROW] as const);
      } else {
        await page.waitForFunction(([tile, row]) => [tile, row].every((selector) => (document.querySelector<HTMLCanvasElement>(`${selector} .shape-mascot canvas`)?.width ?? 0) > 1), [TILE, ROW] as const);
      }
    }
    // the account menu closed, as in the app once a bot is opened: the gallery's shell opens it above the
    // name (the default), over the bottom of the bot list; Escape puts it away (#4854)
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector("[data-sidebar-account-pill][data-menu-opened]") === null);
    await page.waitForTimeout(800);
    console.info("Fluffy ready", options, Date.now() - start, "ms");
    return { context, page };
  }

  /**
   * Over `ms`, a look every 250 ms at the sidebar's mascots on screen (an
   * IntersectionObserver with no margin, as the seats use: the scroll box
   * clips) and the ones alive.
   */
  const looks = async (ms: number) => {
    const all = [...document.querySelectorAll<HTMLElement>("[data-sidebar-mascot] .shape-mascot")];
    const seen = new Map<Element, boolean>();
    const result = { looks: 0, onScreen: 0, alive: 0, missing: 0, offScreenAlive: 0, tileDown: 0, frameMs: [] as number[] };
    if (!all.length) return result;
    let last = performance.now();
    const frame = () => {
      const now = performance.now();
      result.frameMs.push(Math.round(now - last));
      last = now;
      animation = requestAnimationFrame(frame);
    };
    let animation = requestAnimationFrame(frame);
    // Start the window after the observer reports every initial intersection.
    const io = await new Promise<IntersectionObserver>((ready) => {
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) seen.set(entry.target, entry.isIntersecting);
        if (seen.size === all.length) ready(observer);
      });
      for (const el of all) observer.observe(el);
    });
    const tile = document.querySelector("button:has([data-sidebar-tile-labels]) .shape-mascot");
    const wait = (delay: number) => new Promise<void>((resolve) => setTimeout(resolve, delay));
    await wait(300);
    const end = performance.now() + ms;
    do {
      await wait(250);
      result.looks += 1;
      const on = all.filter((el) => seen.get(el) === true);
      const alive = all.filter((el) => el.hasAttribute("data-shape-alive"));
      result.onScreen = Math.max(result.onScreen, on.length);
      result.alive = Math.max(result.alive, alive.length);
      result.missing += on.filter((el) => !el.hasAttribute("data-shape-alive")).length;
      result.offScreenAlive += alive.filter((el) => seen.get(el) !== true).length;
      if (tile && seen.get(tile) && !tile.hasAttribute("data-shape-alive")) result.tileDown += 1;
    } while (performance.now() < end);
    cancelAnimationFrame(animation);
    io.disconnect();
    return result;
  };

  async function observe(page: Page, ms: number) {
    const seen = await page.evaluate(looks, ms);
    console.info("Fluffy", page.viewportSize(), JSON.stringify(seen));
    expect(seen.looks, "sidebar observations").toBeGreaterThan(0);
    return seen;
  }

  /**
   * How many different drawings a mascot shows over two seconds, looked at
   * ten times. A live mascot is redrawn thirty times a second: nearly every
   * look differs. A still is painted once, and again when its row is drawn
   * again: one drawing, two at most.
   */
  async function drawings(page: Page) {
    // Sample both faces on the same frames. A round trip per face per
    // sample can spend the whole test waiting for a busy renderer.
    const result = await page.evaluate(async ([tile, row]) => {
      /** Hash the live canvas or the decoded picture used under reduced motion. */
      const pixels = (selector: string) => {
        const root = document.querySelector(`${selector} .shape-mascot`);
        const image = root?.querySelector<HTMLImageElement>("[data-shape-material-still] img");
        let canvas = root?.querySelector("canvas");
        if (image) {
          canvas = document.createElement("canvas");
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          canvas.getContext("2d")!.drawImage(image, 0, 0);
        }
        const data = canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
        if (!data?.length) throw new Error(`No painted mascot for ${selector}`);
        let hash = 0;
        for (let i = 0; i < data.length; i += 5) hash = (hash * 31 + data[i]!) | 0;
        return hash;
      };
      const tiles = new Set<number>();
      const rows = new Set<number>();
      const start = performance.now();
      const sampleMs: number[] = [];
      for (let look = 0; look < 10; look += 1) {
        sampleMs.push(Math.round(performance.now() - start));
        tiles.add(pixels(tile));
        rows.add(pixels(row));
        await new Promise<void>((resolve) => setTimeout(resolve, 200));
      }
      return { tile: tiles.size, row: rows.size, sampleMs };
    }, [TILE, ROW] as const);
    console.info("Fluffy drawings", result);
    return result;
  }

  beforeAll(async () => {
    gallery = await createServer({ root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
    await gallery.listen();
    const address = gallery.httpServer!.address();
    const port = typeof address === "object" && address ? address.port : 0;
    url = `http://127.0.0.1:${port}/src/gallery/app-shell-sidebar.html?shapes=30&material=fluffy&skin=pulsatrix-light&lang=en`;
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
    // a throwaway load: Vite optimizes dependencies on the first visit
    const warm = await browser.newPage();
    warm.setDefaultTimeout(300_000);
    await warm.goto(url, { waitUntil: "load" });
    await warm.waitForSelector(".shape-mascot");
    await warm.waitForTimeout(2500);
    webgl2 = await warm.evaluate(() => document.createElement("canvas").getContext("webgl2") !== null);
    await warm.close();
    if (!webgl2) console.log("sidebar-mascot-quality ui e2e: this browser has no WebGL2, the materials are drawn flat; the canvas checks are skipped");
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await gallery?.close();
    await removeTempDir(cacheDir);
  });

  it("paints the tile's and a row's mascot with one pixel for each pixel of the screen", async () => {
    const { context, page } = await open();
    try {
      // Freeze only the engine's breathing transform. Ancestor scaling must
      // still be reflected in the measured rectangle.
      await page.addStyleTag({ content: ".shape-mascot canvas { transform: none !important; }" });
      // nothing between the mascot and the sidebar enlarges it: the fill is its laid-out size
      const enlarged = await page.evaluate((selector) => {
        const found: string[] = [];
        for (let el = document.querySelector(`${selector} .shape-mascot`); el && !el.matches("aside, nav, body"); el = el.parentElement) {
          const { transform } = getComputedStyle(el);
          if (transform.startsWith("matrix(") && Number(transform.slice(7).split(",")[0]) > 1.01) found.push(transform);
        }
        return found;
      }, TILE);
      expect(enlarged).toEqual([]);
      if (!webgl2) return;
      for (const selector of [TILE, ROW]) {
        const canvas = await page.evaluate(readCanvas, selector);
        expect(canvas, selector).not.toBeNull();
        // the engine lays its bitmap out on whole device pixels: within one pixel of what is shown
        expect(Math.abs(canvas!.pixels - canvas!.needed), `${selector}: ${canvas!.pixels} pixels shown over ${canvas!.needed}`).toBeLessThanOrEqual(1.5);
        expect(canvas!.ratio, selector).toBeGreaterThan(0.98);
        // shown as it is laid out (a whole number of CSS px in offsetWidth): nothing enlarges it
        expect(Math.abs(canvas!.shown - canvas!.laidOut), selector).toBeLessThanOrEqual(1);
      }
      // the tile's mascot fills its 60 px box: about 83 px across, 166 pixels at a ratio of 2
      expect((await page.evaluate(readCanvas, TILE))!.pixels).toBeGreaterThan(150);
    } finally {
      await context.close();
    }
  }, 180_000);

  it("moves the tile's and a row's mascot, and holds them still under reduced motion", async () => {
    if (!webgl2) return;
    const alive = await open();
    try {
      const seen = await drawings(alive.page);
      expect(seen.tile, "the tile's mascot").toBeGreaterThanOrEqual(5);
      expect(seen.row, "a row's mascot").toBeGreaterThanOrEqual(5);
      expect(await alive.page.locator(`${TILE} .shape-mascot[data-shape-alive]`).count()).toBe(1);
    } finally {
      await alive.context.close();
    }
    const reduced = await open({ reducedMotion: "reduce" });
    try {
      const seen = await drawings(reduced.page);
      expect(seen.tile, "the tile's mascot, reduced motion").toBeLessThanOrEqual(2);
      expect(seen.row, "a row's mascot, reduced motion").toBeLessThanOrEqual(2);
      expect(await reduced.page.locator(".shape-mascot[data-shape-alive]").count()).toBe(0);
    } finally {
      await reduced.context.close();
    }
  }, 180_000);

  it("keeps every mascot on screen alive in a window of the usual height, the account menu closed: no turn to take", async () => {
    for (const height of [860, 1000]) {
      const usual = await open({ height });
      try {
        const seen = await observe(usual.page, 4000);
        // the pinned tile and nine rows at 860 px, eleven at 1000 px (the gallery's thirty bots)
        expect(seen.onScreen, `${height}px`).toBeGreaterThanOrEqual(height === 860 ? 9 : 11);
        expect(seen.onScreen, `${height}px: under the seats`).toBeLessThanOrEqual(ALIVE_SEATS);
        expect(seen.missing, `${height}px: a mascot on screen still`).toBe(0);
        expect(seen.offScreenAlive, `${height}px: a mascot off screen alive`).toBe(0);
        expect(seen.tileDown, `${height}px: the pinned tile still`).toBe(0);
      } finally {
        await usual.context.close();
      }
    }
  }, 180_000);

  it("keeps no more mascots alive than the page has seats in a tall window, the pinned tile at every turn, and none off screen", async () => {
    // a window tall enough to show the thirty bots at once
    const tall = await open({ height: 2400 });
    try {
      const count = () => tall.page.evaluate(() => ({
        onScreen: [...document.querySelectorAll("[data-sidebar-mascot] .shape-mascot")].filter((el) => el.getBoundingClientRect().top < window.innerHeight).length,
        alive: document.querySelectorAll(".shape-mascot[data-shape-alive]").length,
      }));
      const first = await count();
      expect(first.onScreen).toBeGreaterThan(ALIVE_SEATS);
      expect(first.alive).toBe(ALIVE_SEATS);
      // the mascots at rest take turns: after a while, others are alive; never the pinned tile's turn
      const who = () => tall.page.evaluate(() => [...document.querySelectorAll(".shape-mascot")].map((el, i) => (el.hasAttribute("data-shape-alive") ? i : -1)).filter((i) => i >= 0).join(","));
      const before = await who();
      const seen = await observe(tall.page, 4500);
      expect(await who()).not.toBe(before);
      expect(seen.tileDown, "the pinned tile still").toBe(0);
      expect(seen.alive).toBe(ALIVE_SEATS);
      expect((await count()).alive).toBe(ALIVE_SEATS);
    } finally {
      await tall.context.close();
    }
    const usual = await open();
    try {
      const state = await usual.page.evaluate(() => {
        const all = [...document.querySelectorAll<HTMLElement>(".shape-mascot")];
        const far = all.filter((el) => el.getBoundingClientRect().top > window.innerHeight + 200);
        return { far: far.length, farAlive: far.filter((el) => el.hasAttribute("data-shape-alive")).length };
      });
      expect(state.far).toBeGreaterThan(0);
      expect(state.farAlive).toBe(0);
    } finally {
      await usual.context.close();
    }
    // a closed drawer (under 420 px) slides the sidebar off the left edge: no mascot of it lives, its loop stops
    const narrow = await open({ width: 390, painted: false });
    try {
      expect(await narrow.page.locator("[data-sidebar]").getAttribute("data-sidebar-layout")).toBe("drawer");
      const tile = await narrow.page.evaluate((selector) => document.querySelector(`${selector} .shape-mascot`)!.getBoundingClientRect().right, TILE);
      expect(tile).toBeLessThan(0);
      expect(await narrow.page.locator(".shape-mascot[data-shape-alive]").count()).toBe(0);
    } finally {
      await narrow.context.close();
    }
  }, 180_000);
});
