#!/usr/bin/env node
/** Headless captures of the summary choice, the compaction line and accepted
 * choices. Real Chrome, no window. Usage:
 * node scripts/capture/summary-choices.mjs --out DIR --port N --mode before|after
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
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "summary-choices")));
const port = Number(arg("--port", "5391"));
const mode = arg("--mode", "after");

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("gallery did not start");
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/summary-choices.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 880, height: 900 }, deviceScaleFactor: 2 });
  for (const lang of ["en", "fr"]) {
    for (const theme of ["light", "dark"]) {
      await page.goto(`${base}?lang=${lang}&theme=${theme}&phase=${mode}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(300);
      await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
      for (const scene of ["summaries", "compaction", "choices"]) {
        const file = join(outDir, `${mode}-${lang}-${theme}-${scene}.png`);
        await page.locator(`[data-lot-02-${scene}]`).screenshot({ path: file });
        console.log(file);
      }
    }
  }
} finally {
  if (browser) await browser.close();
  if (vite.pid) process.kill(vite.pid, "SIGTERM");
}
