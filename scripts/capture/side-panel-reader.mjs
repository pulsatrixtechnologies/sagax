#!/usr/bin/env node
/**
 * Headless screenshots of the bot panel's reading with the side-panel switch
 * on (M-20261216-012, lots L1b, L1d and L1e), gallery
 * src/gallery/side-panel-reader.html: the real BotSettingsDialog beside a
 * plain conversation. Views: before (switch off), page (a page read in the
 * panel), claude (a claude.ai artifact read live), library (the bot's
 * claude.ai artifacts on top of its Library), failure (an artifact that
 * could not be read). Light and dark, French then English. The server is a
 * fetch stub in the gallery; no claude.ai request leaves. Headless Chrome
 * only: no window opens.
 * Usage: node scripts/capture/side-panel-reader.mjs [--out DIR] [--port N] [--views a,b]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "verification", "assets", "side-panel-reader"));
const port = Number(arg("--port") ?? 5397);
const views = (arg("--views") ?? "before,page,claude,library,failure").split(",");
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
// what each view waits for before its shot
const ready = {
  before: '[data-panel-bot] [data-panel-tab="library"][aria-selected="true"]',
  page: "[data-side-reader] [data-page-surface] iframe",
  claude: "[data-side-reader] iframe[data-claude-artifact-frame]",
  library: '[data-panel-bot] [data-library-group="claude"] [data-claude-artifact-row]',
  failure: '[data-side-reader] [data-claude-artifact-unavailable] [data-claude-artifact-owned]',
};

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
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/side-panel-reader.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  // a sandboxed frame drawn in its own process comes out at half size in a
  // 2x headless shot; in one process it is drawn as the app draws it
  browser = await chromium.launch({ headless: true, args: ["--disable-features=IsolateSandboxedIframes"], ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(120_000);
  page.on("pageerror", (error) => { console.error("pageerror", error.message); });
  // no claude.ai or other outside request ever leaves the capture
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  for (const view of views) {
    for (const { id, label } of skins) {
      for (const lang of ["fr", "en"]) {
        // the gallery server may reload once while it prepares its modules
        for (let attempt = 1; ; attempt += 1) {
          await page.goto(`${base}?view=${view}&skin=${id}&lang=${lang}`, { waitUntil: "load" });
          try { await page.waitForSelector(ready[view]); break; } catch (error) { if (attempt >= 3) throw error; }
        }
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(700);
        const name = `${view}-${label}-${lang}.png`;
        await page.locator("[data-gallery-sample]").screenshot({ path: join(outDir, name) });
        console.log(name);
      }
    }
  }
} finally {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid); } catch { /* already gone */ }
  if (log.trim()) console.error(log.slice(-2000));
}
