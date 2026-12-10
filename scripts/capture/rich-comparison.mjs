#!/usr/bin/env node
/**
 * Headless screenshots of the answer comparison card (shared/widget-comparison.ts): src/gallery/rich-answers.html
 * with only=comparison, in each real state (running, mixed, done, preferred, stopped, plain text), light and dark,
 * English and French, wide (side by side) and narrow (stacked). Headless Chromium only: no window opens.
 * Usage: node scripts/capture/rich-comparison.mjs [--out DIR] [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "proof", "rich-comparison"));
const port = Number(arg("--port") ?? 5391);
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
const states = ["running", "mixed", "done", "preferred", "stopped", "text"];
const widths = [1100, 390];

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/rich-answers.html`;
  for (const start = Date.now(); ; await new Promise((done) => setTimeout(done, 500))) {
    try { if ((await fetch(base)).status < 500) break; } catch { /* retry */ }
    if (Date.now() - start > 180_000) throw new Error("gallery did not start");
  }
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}) });
  for (const { id, label } of skins) for (const lang of ["en", "fr"]) for (const width of widths) {
    const page = await browser.newPage({ viewport: { width, height: 1000 }, deviceScaleFactor: 2 });
    for (const state of states) {
      const query = state === "text" ? "state=done&text=1" : `state=${state}`;
      await page.goto(`${base}?only=comparison&skin=${id}&lang=${lang}&${query}&bare=1`, { waitUntil: "load" });
      await page.waitForSelector("[data-gallery-comparison] > *", { timeout: 30_000 });
      await page.waitForTimeout(400);
      await page.locator("[data-gallery-comparison]").screenshot({ path: join(outDir, `comparison-${state}-${label}-${lang}-${width}.png`) });
    }
    await page.close();
  }
  console.log(`captures in ${outDir}`);
} catch (error) {
  console.error(error, log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  try { process.kill(-vite.pid, "SIGTERM"); } catch { /* already gone */ }
}
