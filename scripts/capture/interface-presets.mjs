#!/usr/bin/env node
/**
 * Headless screenshot of the presets screen (src/gallery/interface-presets.html)
 * in light and dark, English and French. Headless Chromium only: no window
 * opens. Usage: node scripts/capture/interface-presets.mjs [--out DIR] [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chrome> to use the system browser)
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
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "interface-presets")));
const port = Number(arg("--port", "5471"));
if (port === 5173) throw new Error("port 5173 is never used");

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/interface-presets.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}) });
  for (const skin of [{ id: "pulsatrix-light", label: "light" }, { id: "pulsatrix", label: "dark" }]) {
    for (const lang of ["en", "fr"]) {
      const page = await browser.newPage({ viewport: { width: 920, height: 640 }, deviceScaleFactor: 2, colorScheme: skin.label });
      page.on("pageerror", (error) => console.error("page error:", error.stack));
      await page.route("**/api/**", (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not in this gallery" }) }));
      await page.goto(`${base}?skin=${skin.id}&lang=${lang}`, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-preset-tile]", { timeout: 60_000 });
      const tiles = await page.$$eval("[data-preset-tile]", (nodes) => nodes.map((node) => node.getAttribute("data-preset-tile")));
      console.log(skin.label, lang, "tiles:", tiles.join(","));
      await page.locator("[data-settings-card=appearance\\.presets]").screenshot({ path: join(outDir, `interface-presets-${skin.label}-${lang}.png`), animations: "disabled" });
      await page.close();
    }
  }
} catch (error) {
  console.error(error);
  console.error(log);
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}