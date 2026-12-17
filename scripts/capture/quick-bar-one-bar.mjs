#!/usr/bin/env node
/**
 * Captures of the one Quick bar (D-20261217-017, D-20261217-018) on a synthetic Mac screen (1440 x 900): where it
 * opens after the shortcut, with a pick and the answer, in a call, and while the point layer is up. Headless Chrome
 * only, from the gallery (src/gallery/quick-bar.html). Prints where the bar is drawn in each scene, so the layer's
 * bar and the shortcut's bar can be compared to the pixel.
 *
 *   node scripts/capture/quick-bar-one-bar.mjs [--out DIR] [--port N]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "quick-bar-one-bar")));
const port = Number(arg("--port", "5389"));

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
try {
  const origin = `http://127.0.0.1:${port}`;
  await waitForServer(`${origin}/src/gallery/quick-bar.html`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CHROMIUM ? { executablePath: process.env.SAGAX_CHROMIUM } : { channel: "chrome" }) });
  const scenes = [["bar", "dark"], ["layer", "dark"], ["answer", "dark"], ["call", "dark"], ["bar", "light"], ["layer", "light"]];
  for (const [mode, look] of scenes) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(120_000);
    await page.goto(`${origin}/src/gallery/quick-bar.html?mode=${mode}&lang=en&skin=${look === "light" ? "daylight" : "midnight"}`);
    await page.waitForSelector("[data-point-bar]");
    // The bar's entrance and its fitted width settle (bloom and fitWidth are 220 ms).
    await page.waitForTimeout(900);
    const box = await page.evaluate(() => {
      const r = document.querySelector("[data-point-bar]").getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), middle: Math.round(r.left + r.width / 2) };
    });
    console.log(`${mode}-${look}: bar left=${box.left} top=${box.top} width=${box.width} middle=${box.middle}`);
    await page.screenshot({ path: join(outDir, `${mode}-${look}.png`) });
    await page.close();
  }
} finally {
  await browser?.close();
  vite.kill();
}
