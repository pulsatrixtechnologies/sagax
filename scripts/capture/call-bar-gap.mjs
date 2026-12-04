#!/usr/bin/env node
/**
 * Captures of the call bar gap and the call lock (#6317): unified chat and
 * thread mode, desktop and phone width. Headless Chrome only. Prints the
 * measured gap (pill bottom to call bar top) and whether the lock exists.
 *
 *   node scripts/capture/call-bar-gap.mjs [--out DIR] [--port N] [--prefix before|after]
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
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "call-bar-gap")));
const port = Number(arg("--port", "5371"));
const prefix = arg("--prefix", "after");

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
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
try {
  const origin = `http://127.0.0.1:${port}`;
  await waitForServer(`${origin}/src/gallery/call-bar-gap.html`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CHROMIUM ? { executablePath: process.env.SAGAX_CHROMIUM } : { channel: "chrome" }) });
  for (const threads of [0, 1]) {
    for (const [name, width, height] of [["desktop", 1000, 560], ["iphone", 390, 760]]) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
      page.setDefaultTimeout(120_000);
      await page.goto(`${origin}/src/gallery/call-bar-gap.html?skin=pulsatrix&lang=en&threads=${threads}`);
      await page.waitForSelector("[data-voice-call-dock]");
      await page.waitForTimeout(800);
      const m = await page.evaluate(() => {
        const pill = document.querySelector("[data-bot-header-pill]")?.getBoundingClientRect();
        const bar = document.querySelector("[data-voice-pill]")?.getBoundingClientRect();
        return { gap: pill && bar ? Math.round((bar.top - pill.bottom) * 10) / 10 : null, lock: !!document.querySelector("[data-call-header-lock]") };
      });
      console.log(`${prefix} ${threads ? "threads" : "unified"} ${name}: gap=${m.gap}px lock=${m.lock}`);
      await page.screenshot({ path: join(outDir, `${prefix}-${threads ? "threads" : "unified"}-${name}.png`) });
      await page.close();
    }
  }
} finally {
  await browser?.close();
  vite.kill();
}
