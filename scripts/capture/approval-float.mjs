#!/usr/bin/env node
/**
 * #10228: headless captures of the floating approval copy over the composer
 * (src/gallery/approval-float.html): the reader has scrolled up, the
 * transcript's own card is off screen, the reminder floats its copy. Each
 * shot logs the three answers' visual order and whether every one of them
 * lies inside the floating surface; a clipped answer fails the run.
 * Synthetic data only. Headless Chrome, own Vite port (never 5173).
 * Usage: node scripts/capture/approval-float.mjs [--out DIR] [--port N] [--tag before|after]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const tag = arg("--tag") ?? "after";
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "approval-float"));
const port = Number(arg("--port") ?? 5295);
const SHOTS = [
  { skin: "daylight", lang: "fr", width: 390 },
  { skin: "daylight", lang: "en", width: 390 },
  { skin: "midnight", lang: "fr", width: 390 },
  { skin: "midnight", lang: "en", width: 390 },
  { skin: "daylight", lang: "fr", width: 1440 },
  { skin: "midnight", lang: "fr", width: 1440 },
];
const FIRST = { fr: "Permettre une fois", en: "Allow once" };

async function waitForServer(url, ms = 180_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error("gallery did not start");
}

const viteBin = join(root, "node_modules", "vite", "bin", "vite.js");
const vite = spawn(process.execPath, [viteBin, "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let browser;
let failed = false;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/approval-float.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  for (const shot of SHOTS) {
    const page = await browser.newPage({ viewport: { width: shot.width, height: shot.width < 600 ? 844 : 900 }, deviceScaleFactor: 2 });
    page.on("pageerror", (error) => { failed = true; console.log(`ERROR: ${String(error?.stack ?? error).slice(0, 600)}`); });
    await page.goto(`${base}?${new URLSearchParams({ skin: shot.skin, lang: shot.lang, width: String(shot.width) })}`, { waitUntil: "load" });
    await page.waitForSelector("[data-inline-approval]");
    // the reader scrolls up: the transcript's own card leaves the screen
    await page.evaluate(() => { const scroller = document.querySelector("[data-virtual-root]"); scroller.scrollTop = scroller.scrollHeight; });
    await page.waitForSelector("[data-approval-fallback]", { timeout: 10_000 });
    await page.waitForTimeout(600);
    const report = await page.evaluate(() => {
      const surface = document.querySelector("[data-approval-fallback]");
      const box = surface.getBoundingClientRect();
      const buttons = [...surface.querySelectorAll("[data-approval-buttons] button:not(:disabled)")];
      const boxes = buttons.map((button) => ({ label: button.textContent?.trim() ?? "", rect: button.getBoundingClientRect() }));
      return {
        top: boxes.map(({ label, rect }) => ({ label, top: Math.round(rect.top) })).sort((a, b) => a.top - b.top).map((entry) => entry.label),
        clipped: boxes.filter(({ rect }) => rect.width <= 0 || rect.top < box.top - 1 || rect.bottom > box.bottom + 1).map(({ label }) => label),
      };
    });
    console.log(`${tag} ${shot.skin} ${shot.lang} ${shot.width}: order=${JSON.stringify(report.top)} clipped=${JSON.stringify(report.clipped)}`);
    if (report.clipped.length > 0 || report.top.length < 3) failed = true;
    if (tag === "after" && shot.width < 600 && report.top[0] !== FIRST[shot.lang]) failed = true;
    await page.screenshot({ path: join(outDir, `${tag}-${shot.skin}-${shot.lang}-${shot.width}.png`) });
    await page.close();
  }
} catch (error) {
  failed = true;
  console.log(String(error?.stack ?? error));
} finally {
  await browser?.close();
  try { process.kill(-vite.pid); } catch { /* gone */ }
}
process.exit(failed ? 1 : 0);