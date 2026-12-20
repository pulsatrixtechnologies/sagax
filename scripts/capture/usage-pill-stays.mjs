#!/usr/bin/env node
/**
 * Headless captures of the usage pill in the message bar (#8292,
 * src/gallery/usage-pill-stays): the bar as it opens, then another
 * conversation opened while Claude limits the plan read (HTTP 429), and the
 * pill's detail then. Prints whether the pill is in the bar and what it says.
 * Headless Chrome only.
 * Usage: node scripts/capture/usage-pill-stays.mjs [--out DIR] [--port N] [--prefix before|after]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "usage-pill-stays"));
const port = Number(arg("--port") ?? 5186);
const prefix = arg("--prefix") ?? "after";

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
  const base = `http://127.0.0.1:${port}/src/gallery/usage-pill-stays.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: process.env.SAGAX_CAPTURE_CHANNEL ?? "chrome" });
  const pill = (page) => page.evaluate(() => {
    const half = document.querySelector('[data-composer-meter-half="usage"]');
    return half ? `pill "${half.querySelector("[data-usage-pill-text]")?.textContent ?? ""}"` : "no pill";
  });
  for (const step of ["first", "switch"]) {
    const page = await browser.newPage({ viewport: { width: 720, height: 360 }, deviceScaleFactor: 2 });
    await page.goto(`${base}?skin=pulsatrix&lang=en&step=${step}`, { waitUntil: "networkidle", timeout: 180_000 });
    if (step === "switch") await page.waitForSelector('[data-gallery-step="switched"]');
    await page.waitForTimeout(1200);
    console.log(`${prefix} ${step}: ${await pill(page)}`);
    await page.screenshot({ path: join(outDir, `${prefix}-${step}.png`) });
    if (step === "switch" && await page.$('[data-composer-meter-half="usage"]')) {
      await page.click('[data-composer-meter-half="usage"]');
      await page.waitForTimeout(600);
      const note = await page.evaluate(() => document.querySelector('[data-composer-meter-detail="usage"] [data-usage-account="claude"]')?.textContent ?? "");
      console.log(`${prefix} switch detail: ${note}`);
      await page.screenshot({ path: join(outDir, `${prefix}-switch-detail.png`) });
    }
    await page.close();
  }
} finally {
  await browser?.close();
  try { process.kill(-vite.pid); } catch { /* gone */ }
}
