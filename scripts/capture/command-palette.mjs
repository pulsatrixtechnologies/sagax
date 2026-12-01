#!/usr/bin/env node
// Headless before/after captures for Sagax issue #5986 (command palette).
// Gallery Vite on an allowed port; headless Chrome only (channel: chrome).
// Shoots English and French, dark and light, plus scrolled action rows and a
// message hit. usage:
//   node scripts/capture/command-palette.mjs --root <worktree> --mode before|after --out DIR [--port 5199]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const root = arg("root", process.cwd());
const mode = arg("mode", "after");
const out = arg("out", join(root, "artifacts/captures/palette-5986"));
const port = Number(arg("port", "5199"));
assert(mode === "after" || mode === "before", "--mode is after or before");
assert(port >= 5176 && port <= 5206, "Use an allowed Vite port (5176 to 5206).");

const vite = spawn(
  process.execPath,
  [join(root, "node_modules/vite/bin/vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
);
let viteLog = "";
vite.stdout.on("data", (chunk) => { viteLog += chunk; });
vite.stderr.on("data", (chunk) => { viteLog += chunk; });
const exited = new Promise((done) => vite.once("exit", done));

/** Open the gallery palette and wait for the dialog. */
async function openPalette(page, { lang, skin, query = "", hit = false }) {
  const params = new URLSearchParams({ lang, skin });
  if (query) params.set("query", query);
  if (hit) params.set("hit", "1");
  // load, not networkidle: the gallery's search debounce keeps the network busy.
  await page.goto(`http://127.0.0.1:${port}/src/gallery/command-palette.html?${params}`, { waitUntil: "load" });
  await page.waitForSelector('[role="dialog"]', { timeout: 20_000 });
  await page.waitForTimeout(500);
}

/** Scroll a row into view and leave the keyboard selection on it. */
async function selectRow(page, rowId) {
  const row = page.locator(`[data-palette-row="${rowId}"]`).first();
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  await page.waitForTimeout(150);
}

let browser;
try {
  for (let attempt = 0; ; attempt++) {
    if (vite.exitCode !== null) throw new Error(`Vite exited: ${viteLog}`);
    try {
      if ((await fetch(`http://127.0.0.1:${port}/src/gallery/command-palette.html`)).ok) break;
    } catch { /* still starting */ }
    if (attempt >= 120) throw new Error(`Vite did not start: ${viteLog}`);
    await new Promise((ready) => setTimeout(ready, 500));
  }
  await mkdir(out, { recursive: true });
  const { chromium } = await import(`${join(root, "node_modules/playwright/index.mjs")}`);
  browser = await chromium.launch({
    headless: true,
    channel: "chrome",
    ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}),
  });

  const shots = [];
  for (const lang of ["en", "fr"]) {
    for (const scheme of ["dark", "light"]) {
      const skin = scheme === "dark" ? "pulsatrix" : "pulsatrix-light";
      const context = await browser.newContext({
        viewport: { width: 900, height: 720 },
        deviceScaleFactor: 2,
        colorScheme: scheme,
      });
      const page = await context.newPage();

      // Default open: Recent + Conversations + Bots with the selected band.
      await openPalette(page, { lang, skin });
      const base = join(out, `${mode}-${lang}-${scheme}.png`);
      await page.locator('[role="dialog"]').screenshot({ path: base, animations: "disabled" });
      shots.push(base);

      // Action rows: scroll so settings / help / current bot / connect apps show.
      for (const [name, rowId] of [
        ["settings", "cmd:settings"],
        ["connect-apps", "cmd:connectApps"],
        ["current-bot", "cmd:botSettings"],
        ["help", "help:shortcuts"],
      ]) {
        await selectRow(page, rowId);
        const path = join(out, `${mode}-${lang}-${scheme}-${name}.png`);
        await page.locator('[role="dialog"]').screenshot({ path, animations: "disabled" });
        shots.push(path);
      }

      // Message hit (gallery seeds one when hit=1).
      await openPalette(page, { lang, skin, query: "hello", hit: true });
      await page.waitForSelector('[data-palette-row^="msg:"]', { timeout: 10_000 });
      const hitPath = join(out, `${mode}-${lang}-${scheme}-message.png`);
      await page.locator('[role="dialog"]').screenshot({ path: hitPath, animations: "disabled" });
      shots.push(hitPath);

      await context.close();
    }
  }
  console.log(`OK ${mode} → ${out} (${shots.length} shots)`);
} finally {
  await browser?.close().catch(() => {});
  vite.kill("SIGTERM");
  await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
  if (vite.exitCode === null && vite.signalCode === null) vite.kill("SIGKILL");
}
