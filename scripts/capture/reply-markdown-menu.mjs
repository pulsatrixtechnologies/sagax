#!/usr/bin/env node
/**
 * Headless screenshots of the message-actions gallery with the bot reply's
 * "…" menu open (src/gallery/message-actions.html): the view section's rows,
 * the one that downloads this reply as a Markdown file (#9849). Real Chrome
 * headless (channel "chrome"), DPR 2, no window.
 * Usage: node scripts/capture/reply-markdown-menu.mjs --out DIR --port N [--mode before|after] [--lang en|fr]
 * Files: reply-menu-<lang>-<mode>.png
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
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "reply-markdown-menu")));
const port = Number(arg("--port", "5473"));
const mode = arg("--mode", "after");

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
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/message-actions.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 760, height: 620 }, deviceScaleFactor: 2 });
  for (const lang of ["en", "fr"]) {
    await page.goto(`${base}?lang=${lang}&state=hover&skin=pulsatrix`, { waitUntil: "networkidle" });
    await page.hover('[data-row="bot"] [data-testid="message-actions"]');
    await page.locator('[data-row="bot"] [data-more-button]').first().click();
    await page.waitForSelector("[data-message-menu] [role=menuitem]");
    const file = join(outDir, `reply-menu-${lang}-${mode}.png`);
    await page.screenshot({ path: file });
    console.log(file);
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}