#!/usr/bin/env node
/**
 * Headless captures of the composer's + menu in the window (#8289,
 * src/gallery/composer-plus-place): the + left or right of the field, in a
 * narrow and a wide window, beside a side panel. Prints how far the menu's
 * box runs past the window's and the shell's right edge. Headless Chrome only.
 * Usage: node scripts/capture/composer-plus-place.mjs [--out DIR] [--port N] [--prefix before|after]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "composer-plus-place"));
const port = Number(arg("--port") ?? 5183);
const prefix = arg("--prefix") ?? "after";
const shots = [
  { name: "right-480", width: 480, height: 520, side: "right", panel: false, lang: "en" },
  { name: "right-fr-560", width: 560, height: 520, side: "right", panel: false, lang: "fr" },
  { name: "right-panel-1280", width: 1280, height: 640, side: "right", panel: true, lang: "en" },
  { name: "left-390", width: 390, height: 520, side: "left", panel: false, lang: "fr" },
];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/composer-plus-place.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: process.env.SAGAX_CAPTURE_CHANNEL ?? "chrome" });
  for (const shot of shots) {
    const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: 2 });
    await page.goto(`${base}?skin=pulsatrix&lang=${shot.lang}&side=${shot.side}&panel=${shot.panel ? 1 : 0}`, { waitUntil: "networkidle", timeout: 180_000 });
    await page.waitForSelector("[data-composer-plus-menu]");
    await page.waitForTimeout(500);
    const box = await page.evaluate(() => {
      const menu = document.querySelector("[data-composer-plus-menu]").getBoundingClientRect();
      const shell = document.querySelector("[data-composer-shell]").getBoundingClientRect();
      const plus = document.querySelector("[data-composer-plus]").getBoundingClientRect();
      return { left: Math.round(menu.left), right: Math.round(menu.right), top: Math.round(menu.top), bottom: Math.round(menu.bottom), shellRight: Math.round(shell.right), plusTop: Math.round(plus.top), view: window.innerWidth };
    });
    console.log(`${prefix} ${shot.name}: menu ${box.left}..${box.right} (window ${box.view}, shell ends ${box.shellRight}), past the shell by ${Math.max(0, box.right - box.shellRight)}px, ${box.plusTop - box.bottom}px above the +`);
    await page.screenshot({ path: join(outDir, `${prefix}-${shot.name}.png`) });
    await page.close();
  }
} finally {
  await browser?.close();
  try { process.kill(-vite.pid); } catch { /* gone */ }
}
