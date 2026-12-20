#!/usr/bin/env node
/**
 * Headless screenshots of the presets screen (src/gallery/interface-presets.html):
 * worn, custom, and the confirmation, in light and dark, English and French.
 * System Chrome, headless: no window opens.
 * Reference set: docs/screenshots/interface-presets (cited here so the #1386
 * docs-media guard keeps the PNGs on the product branch). Comparison images
 * that place a third-party screen under the capture are not part of this set.
 * Usage:
 *   node scripts/capture/interface-presets.mjs [--out DIR] [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chrome> to point at the system browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { presetCaptureLaunch, presetCaptureShots } from "./interface-presets-plan.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(root, "docs/screenshots/interface-presets")));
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
console.log("gallery pid", vite.pid);
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/interface-presets.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const chrome = process.env.SAGAX_VERIFY_BROWSER_CHROME;
  browser = await chromium.launch(chrome ? { headless: true, executablePath: chrome } : presetCaptureLaunch());
  for (const shot of presetCaptureShots()) {
    const page = await browser.newPage({ viewport: { width: 920, height: 720 }, deviceScaleFactor: 2, colorScheme: shot.skinLabel });
    page.on("pageerror", (error) => console.error("page error:", error.stack));
    await page.route("**/api/**", (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not in this gallery" }) }));
    await page.goto(`${base}?skin=${shot.skinId}&lang=${shot.lang}&state=${shot.state}`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-preset-tile]", { timeout: 60_000 });
    const file = join(outDir, shot.file);
    if (shot.state === "custom" || shot.state === "confirm") {
      await page.waitForSelector("[data-presets-custom]", { timeout: 60_000 });
    }
    if (shot.state === "confirm") {
      await page.locator("[data-preset-tile=claude]").click();
      await page.waitForSelector("[role=alertdialog]", { timeout: 60_000 });
      await page.screenshot({ path: file, animations: "disabled" });
    } else {
      await page.locator("[data-settings-card=appearance\\.presets]").screenshot({ path: file, animations: "disabled" });
    }
    console.log(shot.skinLabel, shot.lang, shot.state, shot.file);
    await page.close();
  }
} catch (error) {
  console.error(error);
  console.error(log);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (vite.pid) {
    try { process.kill(vite.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}
