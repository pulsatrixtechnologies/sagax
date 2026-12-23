#!/usr/bin/env node
/**
 * The conversation's "..." menu with History (#9816): the real ChatView
 * (gallery src/gallery/page-chat-real.html) with the menu open, so the History
 * row shows over Copy and Export. Writes menu-light.png and menu-dark.png.
 * Headless Chrome only (Playwright channel "chrome"), no window; the gallery
 * answers /api itself.
 *
 *   node scripts/capture/conversation-menu-history.mjs [--out DIR] [--port N] [--lang fr|en]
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
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "conversation-menu-history")));
const port = Number(arg("--port", "5349"));
const lang = arg("--lang", "en");
const THEMES = [
  ["light", "pulsatrix-light"],
  ["dark", "pulsatrix"],
];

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
try {
  const origin = `http://127.0.0.1:${port}`;
  await waitForServer(`${origin}/src/gallery/page-chat-real.html`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const [theme, skin] of THEMES) {
    const page = await browser.newPage({ viewport: { width: 1338, height: 809 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(120_000);
    await page.goto(`${origin}/src/gallery/page-chat-real.html?lang=${lang}&skin=${skin}`, { waitUntil: "networkidle", timeout: 180_000 });
    await page.waitForSelector("[data-gallery-page-chat-real] [data-composer-dock] textarea");
    await page.click("[data-conversation-menu]");
    await page.waitForSelector('[role="menu"] [data-conversation-menu] , [role="menu"]');
    const shot = join(outDir, `menu-${theme}.png`);
    await page.screenshot({ path: shot });
    console.log(shot);
    await page.close();
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}