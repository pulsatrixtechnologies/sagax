#!/usr/bin/env node
/**
 * Captures of the Customize row that shows or hides Deny on desktop notifications (#10573), drawn by the real Customize
 * panel (src/gallery/ui-customize.html) with the desktop app's bridge, and of the same panel without that row in a
 * browser: English and French, light and dark, 390 and 1440 wide. Synthetic data, headless
 * Chrome only, on its own Vite port.
 *   node scripts/capture/banner-deny-customize.mjs [--out DIR] [--port N]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(tmpdir(), "banner-deny-customize")));
const port = Number(arg("--port", "5391"));

const vite = spawn(process.execPath, [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } });
let browser;
try {
  const gallery = `http://127.0.0.1:${port}/src/gallery/ui-customize.html`;
  for (const start = Date.now(); ; await new Promise((done) => setTimeout(done, 400))) {
    if (vite.exitCode !== null) throw new Error(`port ${port} is taken`);
    try { if ((await fetch(gallery)).status < 500) break; } catch { /* retry */ }
    if (Date.now() - start > 120_000) throw new Error("gallery did not start");
  }
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const [scheme, skin] of [["light", "daylight"], ["dark", "pulsatrix"]]) for (const lang of ["en", "fr"]) for (const width of [390, 1440]) {
    for (const desktop of [true, false]) {
      const page = await browser.newPage({ viewport: { width, height: 820 } });
      if (desktop) await page.addInitScript(() => { window.ogb = { onNotificationAction: () => () => undefined }; });
      await page.goto(`${gallery}?skin=${skin}&lang=${lang}&zone=composerBar&customize=1&chrome=1`, { waitUntil: "load", timeout: 180_000 });
      await page.locator("[data-ui-customize-chrome] summary").click({ timeout: 120_000 });
      const row = page.locator("[data-piece-position=bannerDeny]");
      if (!desktop) {
        const last = page.locator("[data-piece-position]").last();
        await last.scrollIntoViewIfNeeded();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        const file = `web-${scheme}-${lang}-${width}.png`;
        await page.screenshot({ path: join(outDir, file) });
        const count = await page.locator("[data-piece-position]").count();
        if (await row.count()) throw new Error(`${file}: the browser lists a row that does nothing`);
        console.log(file, `${count} rows, none for the notification`);
        await page.close();
        continue;
      }
      // The choice is made and the row stays: Show, then Hidden.
      for (const value of ["start", "hidden"]) {
        await row.selectOption(value);
        await row.scrollIntoViewIfNeeded();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        const file = `${value === "start" ? "shown" : "hidden"}-${scheme}-${lang}-${width}.png`;
        await page.screenshot({ path: join(outDir, file) });
        const box = await row.boundingBox();
        console.log(file, JSON.stringify(await row.locator("xpath=..").innerText()), box && box.x >= 0 && box.x + box.width <= width ? "in view" : "CUT");
      }
      await page.close();
    }
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
