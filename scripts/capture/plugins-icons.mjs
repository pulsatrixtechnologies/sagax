#!/usr/bin/env node
/**
 * Headless screenshots of the Plugins page's icons (#10462): Manage (Installed)
 * and Discover, light and dark, at 390 and 1440 px, before and after the site
 * marks come from the plugin's own domain. Copied from plugins-grid.mjs.
 * Usage: node scripts/capture/plugins-icons.mjs [--root DIR] [--out DIR]
 *   [--port N] [--prefix before|after]
 *
 * Reference set: docs/screenshots/plugins-icons (cited here so the #1386
 * docs-media guard keeps the PNGs on the product branch).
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
const root = resolve(arg("--root", here));
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "plugins-icons")));
const port = Number(arg("--port", "5193"));
const prefix = arg("--prefix", "after");

async function waitForServer(url, ms = 180_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { const res = await fetch(url); if (res.status < 500) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Vite gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let viteLog = "";
vite.stdout?.on("data", (c) => { viteLog += c; });
vite.stderr?.on("data", (c) => { viteLog += c; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery`;
  await waitForServer(`${base}/connect-apps.html`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const scheme of ["light", "dark"]) {
    const skin = scheme === "light" ? "pulsatrix-light" : "pulsatrix";
    for (const [label, width] of [["narrow", 390], ["wide", 1440]]) {
      const page = await browser.newPage({ viewport: { width, height: 820 }, deviceScaleFactor: 2, colorScheme: scheme });
      page.on("pageerror", (error) => console.error("page error:", error.stack));
      // third-party favicon services must not be reached by the page (#10462)
      const outside = [];
      page.on("request", (request) => {
        const url = request.url();
        if (/favicon|favicons|s2\//.test(url) && !url.startsWith(base)) outside.push(url);
      });
      await page.goto(`${base}/connect-apps.html?view=manage&skin=${skin}&lang=en`, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-plugins-main]", { timeout: 180_000 });
      if (!(await page.locator('[data-plugins-manage="installed"]').count())) {
        // the installed list opens from the "N connected" stack
        await page.click("[data-plugins-connected]");
      }
      await page.waitForSelector('[data-plugins-manage="installed"]', { timeout: 90_000 });
      await page.waitForTimeout(1500);
      const dialog = page.locator('[role="dialog"]').first();
      await dialog.screenshot({ path: join(outDir, `${prefix}-installed-${label}-${scheme}.png`) });
      console.log("shot", `${prefix}-installed-${label}-${scheme}.png`, outside.length ? `OUTSIDE: ${outside.join(", ")}` : "no third-party favicon request");
      await page.click("[data-plugins-home]");
      await page.waitForSelector('[data-plugins-manage="discover"]');
      await page.waitForTimeout(1500);
      await dialog.screenshot({ path: join(outDir, `${prefix}-discover-${label}-${scheme}.png`) });
      console.log("shot", `${prefix}-discover-${label}-${scheme}.png`, outside.length ? `OUTSIDE: ${outside.join(", ")}` : "no third-party favicon request");
      await page.close();
    }
  }
} catch (error) {
  console.error(error);
  console.error(viteLog.slice(-4000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}