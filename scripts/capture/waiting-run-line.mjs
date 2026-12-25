#!/usr/bin/env node
/**
 * Headless screenshots of the waiting run row's server reason (#10599): the
 * state line of a routine run that waits on the person, before (the server's
 * English reason) and after (the localized line), at 390 and 1440 px, in
 * French. Gallery waiting-run-line, light skin, no window, its own Vite port
 * (never 5173), synthetic data only.
 * Usage: node scripts/capture/waiting-run-line.mjs [--out DIR] [--port N]
 * Files: <before|after>-<390|1440>-fr-light.png
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "waiting-run-line")));
const port = Number(arg("--port", "5372"));

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Vite gallery did not start at ${url}`);
}


const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/waiting-run-line.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const scene of ["before", "after"]) {
    for (const width of [390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 320 }, deviceScaleFactor: 2 });
      await page.goto(`${base}?scene=${scene}&lang=fr&skin=pulsatrix-light&width=${width}`, { waitUntil: "domcontentloaded" });
      const row = page.locator("[data-gallery-state-line]");
      await row.first().waitFor({ state: "visible", timeout: 30_000 });
      await page.waitForTimeout(300);
      const file = join(outDir, `${scene}-${width}-fr-light.png`);
      const box = await row.first().boundingBox();
      await page.screenshot({ path: file, clip: { x: 0, y: Math.max(0, box.y - 8), width, height: 320 } });
      console.log(file);
      await page.close();
    }
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}