#!/usr/bin/env node
/**
 * Headless screenshots of the run end time (#9862) through the real ChatView
 * (gallery turn-fold, Playwright with Chrome, no window): the four layouts,
 * light and dark, at 1440 and 390 px; a turn running, a settled turn closed
 * by a message and one closed by a step, and the hover on a settled turn.
 * Usage: node scripts/capture/run-end-time.mjs [--out DIR] [--port N]
 * Files: <layout>-<theme>-<width>-<scene>.png and <out>/measures.json
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "run-end-time", "gate")));
const port = Number(arg("--port", "5399"));
if (port === 5173) throw new Error("port 5173 is never used");
const chrome = process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const LAYOUTS = ["sagax", "claude", "grok", "dots"];
const THEMES = [["light", "daylight"], ["dark", "pulsatrix"]];
const WIDTHS = [1440, 390];
// A turn running, a settled turn closed by its message, one closed by a step.
const SCENES = [["live", "moment=run2"], ["message", "moment=settled"], ["tool", "moment=toolend"]];

/** Where the run end times sit, in page coordinates, for the gate's read. */
async function measure(page) {
  return page.evaluate(() => {
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
    const ends = [...document.querySelectorAll("[data-run-end-time]")];
    const bars = [...document.querySelectorAll("[data-message-time][data-run-end]")];
    return {
      elements: ends.map(box),
      bars: bars.map((el) => ({ ...box(el), time: el.getAttribute("data-time") })),
      doubleTimes: ends.length + bars.length,
    };
  });
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/turn-fold.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const measures = {};
  for (const layout of LAYOUTS) {
    for (const [theme, skin] of THEMES) {
      for (const width of WIDTHS) {
        const height = width === 390 ? 844 : 900;
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, ...(width === 390 ? { hasTouch: true, isMobile: true } : {}) });
        await page.addInitScript((id) => { try { localStorage.setItem("sagax.interfaceLayout.v1", id); } catch { /* private window */ } }, layout);
        const go = async (query) => {
          await page.goto(`${base}?lang=en&skin=${skin}&tools=1&${query}`, { waitUntil: "networkidle" });
          await page.waitForSelector("[data-gallery-turn-fold]", { timeout: 60_000 });
          await page.waitForTimeout(400);
        };
        for (const [scene, query] of SCENES) {
          await go(query);
          const name = `${layout}-${theme}-${width}-${scene}`;
          measures[name] = await measure(page);
          await page.screenshot({ path: join(outDir, `${name}.png`), fullPage: false });
          console.log(name, JSON.stringify(measures[name]));
        }
        // the hover on the settled turn: the bar's time and no second one
        await go("moment=settled");
        const bubble = page.locator("[data-chat-bubble]").last();
        await bubble.hover();
        await page.waitForTimeout(300);
        const hover = `${layout}-${theme}-${width}-hover`;
        measures[hover] = await measure(page);
        await page.screenshot({ path: join(outDir, `${hover}.png`), fullPage: false });
        console.log(hover, JSON.stringify(measures[hover]));
        await page.close();
      }
    }
  }
  await writeFile(join(outDir, "measures.json"), JSON.stringify(measures, null, 1));
  console.log(`screenshots in ${outDir}`);
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}