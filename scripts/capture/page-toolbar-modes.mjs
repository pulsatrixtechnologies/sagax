#!/usr/bin/env node
/**
 * Headless captures of an open page's toolbar: Options closed, open
 * and each mode, light and dark,
 * English and French (gallery src/gallery/page-viewer.html).
 *
 *   node scripts/capture/page-toolbar-modes.mjs [--out DIR] [--port N]
 *
 * Chrome only, no visible window. Writes notes.json beside the PNGs.
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "proof", "page-toolbar-modes")));
const port = Number(arg("--port", "5391"));

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
const notes = [];
const states = ["collapsed", "expanded", "comments", "annotate", "versions", "edit", "design", "fullscreen", "present"];
try {
  const origin = `http://127.0.0.1:${port}`;
  const gallery = `${origin}/src/gallery/page-viewer.html`;
  await waitForServer(gallery);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({
    headless: true,
    ...(process.env.SAGAX_CHROMIUM ? { executablePath: process.env.SAGAX_CHROMIUM } : { channel: "chrome" }),
  });
  for (const lang of ["en", "fr"]) {
    for (const [scheme, skin] of [["light", "daylight"], ["dark", "pulsatrix"]]) {
      for (const state of states) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 844 }, deviceScaleFactor: 2 });
        page.setDefaultTimeout(60_000);
        await page.goto(`${gallery}?skin=${skin}&lang=${lang}&kind=design`, { waitUntil: "networkidle", timeout: 120_000 });
        await page.waitForSelector("[data-page-viewer-frame]");
        if (state !== "collapsed") {
          await page.click("[data-page-more]");
          await page.waitForSelector("[role=menu]");
          if (state !== "expanded") {
            await page.click(`[data-page-${state === "design" ? "design-system" : state}]`);
            await page.waitForSelector(`[data-page-mode="${state}"]`);
          }
        }
        await page.waitForTimeout(200);
        const file = `${state}-${lang}-${scheme}.png`;
        await page.screenshot({ path: join(outDir, file) });
        notes.push({
          file,
          lang,
          scheme,
          state,
          ...(await page.evaluate(() => ({
            open: document.querySelector("[data-page-more]")?.getAttribute("aria-expanded") ?? "",
            mode: document.querySelector("[data-page-mode-name]")?.textContent ?? "",
            done: document.querySelector("[data-page-mode-done]")?.textContent ?? "",
          }))),
        });
        if (state === "expanded") {
          // Force overflow even with a published page's shorter action list.
          await page.setViewportSize({ width: 1280, height: 320 });
          const menu = page.getByRole("menu");
          await page.waitForFunction(() => {
            const box = document.querySelector('[role="menu"]');
            return box && box.scrollHeight > box.clientHeight;
          });
          // Allow the placement observer to finish processing the viewport resize.
          await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          for (const key of ["ArrowUp", "ArrowDown"]) {
            await page.keyboard.press(key);
            const visible = await menu.evaluate(async (box, last) => {
              // Check after the scroll event and any resulting repositioning.
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              const rows = box.querySelectorAll("button:enabled");
              const row = rows[last ? rows.length - 1 : 0];
              const rect = row.getBoundingClientRect();
              const bounds = box.getBoundingClientRect();
              return row === document.activeElement && rect.top >= bounds.top && rect.bottom <= Math.min(bounds.bottom, innerHeight);
            }, key === "ArrowUp");
            if (!visible) throw new Error(`Short Options menu lost focus or clipped a row after ${key}`);
          }
        }
        await page.close();
      }
    }
  }
  await writeFile(join(outDir, "notes.json"), `${JSON.stringify(notes, null, 2)}\n`);
  console.log(`wrote ${notes.length} captures`);
} finally {
  await browser?.close().catch(() => {});
  vite.kill("SIGTERM");
}
