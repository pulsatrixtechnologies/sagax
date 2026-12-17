#!/usr/bin/env node
/**
 * Headless screenshots of the bot panel opening on the Library tab with the
 * side-panel switch on (M-20261216-012, lot L1a), gallery
 * src/gallery/bot-panel-head.html: the switch goes into localStorage before
 * the page loads, so the panel's fresh opening lands on Library. Light and
 * dark, French and English. Headless Chrome only: no window opens.
 * Usage: node scripts/capture/bot-panel-library-first.mjs [--out DIR] [--port N] [--prefix after]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "verification", "assets", "bot-panel-library-first"));
const port = Number(arg("--port") ?? 5391);
const prefix = arg("--prefix") ?? "after";
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
  detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/bot-panel-head.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(120_000);
  page.on("pageerror", (error) => { console.error("pageerror", error.message); });
  // The switch on before any page script reads it: the opening lands on Library.
  await page.addInitScript(() => { try { localStorage.setItem("sagax.sidePanelLibrary.v1", "on"); } catch { /* no storage */ } });
  for (const { id, label } of skins) {
    for (const lang of ["en", "fr"]) {
      await page.goto(`${base}?skin=${id}&lang=${lang}`, { waitUntil: "load" });
      await page.waitForSelector('[data-panel-bot] [data-panel-tab][aria-selected="true"][data-panel-tab="library"]');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      const panel = page.locator("[data-panel-bot]");
      const name = `${prefix}-${label}-${lang}.png`;
      await panel.screenshot({ path: join(outDir, name) });
      console.log(name);
    }
  }
} finally {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid); } catch { /* already gone */ }
  if (log.trim()) console.error(log.slice(-2000));
}