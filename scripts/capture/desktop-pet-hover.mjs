#!/usr/bin/env node
/**
 * The desktop companion under the pointer (#11690), from its real window page
 * (src/gallery/desktop-pet-mascot.html?window=<character>): captures at rest,
 * under the pointer, pressed and after the pointer left, light and dark, and
 * the hover transition measured frame by frame (frame times, the character's
 * width, layouts). Headless Chromium only, no visible window.
 * Usage: node scripts/capture/desktop-pet-hover.mjs --base URL --out DIR [--prefix NAME] [--characters owl,shape] [--chrome PATH]
 * --base: a running gallery server (pnpm exec vite --config vite.gallery.config.ts --port N).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const arg = (name, fallback) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : fallback; };
const base = arg("--base");
const out = arg("--out");
if (!base || !out) throw new Error("--base and --out are required");
const outDir = resolve(out);
const prefix = arg("--prefix", "hover");
const characters = arg("--characters", "owl,shape").split(",");
const SKINS = [{ name: "light", skin: "pulsatrix-light" }, { name: "dark", skin: "pulsatrix" }];
const WINDOW = { width: 352, height: 716 };
/** The character and the room around it, in the window. */
const CLIP = { x: 92, y: 456, width: 260, height: 260 };

await mkdir(outDir, { recursive: true });
const chrome = arg("--chrome") ?? process.env.SAGAX_VERIFY_BROWSER_CHROME;
const browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}) });
const report = { prefix, chromium: browser.version(), characters: {} };

const open = async (query, options = {}) => {
  const context = await browser.newContext({ viewport: WINDOW, deviceScaleFactor: 2, ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => { console.error("page error:", error.message); process.exitCode = 1; });
  await page.goto(`${base}/src/gallery/desktop-pet-mascot.html?${new URLSearchParams(query)}`, { waitUntil: "load" });
  await page.waitForSelector(".fb-body svg, .fb-body img, .fb-body canvas", { timeout: 60_000 });
  await page.mouse.move(5, 5);
  await page.waitForTimeout(700);
  return { context, page };
};
/** The width the character is drawn at (its 120 px box, scaled). */
const drawnWidth = (page) => page.evaluate(() => Math.round(document.querySelector(".fb-body").getBoundingClientRect().width * 10) / 10);
const center = (page) => page.evaluate(() => {
  const box = document.querySelector(".fb-body").getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height * 0.6 };
});

/** One crossing (in, or out): every frame's time and the width drawn on it, and the layouts it cost. */
const crossing = async (page, x, y) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const count = async () => (await cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "LayoutCount").value;
  // the page's own life (the character's frames) lays out too: the same time without the pointer is the baseline
  const idleFrom = await count();
  await page.waitForTimeout(400);
  const idle = (await count()) - idleFrom;
  await page.evaluate(() => {
    const body = document.querySelector(".fb-body");
    const frames = [];
    const start = performance.now();
    window.__frames = new Promise((done) => {
      const step = (at) => {
        frames.push({ at: Math.round((at - start) * 10) / 10, width: Math.round(body.getBoundingClientRect().width * 10) / 10 });
        if (at - start < 400) requestAnimationFrame(step); else done(frames);
      };
      requestAnimationFrame(step);
    });
  });
  const from = await count();
  await page.mouse.move(x, y);
  const frames = await page.evaluate(() => window.__frames);
  const layouts = (await count()) - from;
  const deltas = frames.slice(1).map((frame, index) => Math.round((frame.at - frames[index].at) * 10) / 10);
  return { layouts, idleLayouts: idle, frames: frames.length, worstFrameMs: Math.max(...deltas), deltasMs: deltas, widths: frames.map((frame) => frame.width) };
};

for (const character of characters) {
  const entry = (report.characters[character] = {});
  for (const { name, skin } of SKINS) {
    const { context, page } = await open({ window: character, skin });
    const shot = (state) => page.screenshot({ path: join(outDir, `${prefix}-${character}-${name}-${state}.png`), clip: CLIP });
    const at = await center(page);
    const widths = { rest: await drawnWidth(page) };
    await shot("rest");
    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(600);
    widths.hover = await drawnWidth(page);
    await shot("hover");
    await page.mouse.down();
    await page.waitForTimeout(250);
    widths.pressed = await drawnWidth(page);
    await shot("pressed");
    await page.mouse.up();
    await page.mouse.move(5, 5);
    await page.waitForTimeout(900);
    widths.left = await drawnWidth(page);
    entry[name] = { widths, resizes: await page.evaluate(() => window.__companion.resizes) };
    await context.close();
  }
  const { context, page } = await open({ window: character, skin: "pulsatrix" });
  const at = await center(page);
  entry.enter = await crossing(page, at.x, at.y);
  await page.waitForTimeout(400);
  entry.leave = await crossing(page, 5, 5);
  await context.close();
  const still = await open({ window: character, skin: "pulsatrix", reduced: "1" }, { reducedMotion: "reduce" });
  const point = await center(still.page);
  entry.reducedMotion = await crossing(still.page, point.x, point.y);
  await still.context.close();
}
await browser.close();
await writeFile(join(outDir, `${prefix}-report.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report));
