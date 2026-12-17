#!/usr/bin/env node
/** Headless captures of the message-box suggestion (M-20261216-012, lot L2b):
 * the real ChatView, the personalize switch on (the suggestion in the empty
 * box) and off (the chips under the reply). Real Chrome, no window. Usage:
 * node scripts/capture/composer-suggestions.mjs --out DIR --port N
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
const outDir = resolve(arg("--out", join(root, "docs", "verification", "assets", "composer-suggestions")));
const port = Number(arg("--port", "5417"));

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
  const base = `http://127.0.0.1:${port}/src/gallery/composer-suggestions.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1120, height: 760 }, deviceScaleFactor: 2 });
  for (const lang of ["en", "fr"]) {
    for (const theme of ["light", "dark"]) {
      for (const mode of ["after", "before"]) {
        await page.goto(`${base}?lang=${lang}&theme=${theme}${mode === "before" ? "&off=1" : ""}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(400);
        const file = join(outDir, `suggestion-in-box-${mode}-${theme}-${lang}.png`);
        await page.screenshot({ path: file });
        console.log(file);
      }
    }
  }
} finally {
  if (browser) await browser.close();
  if (vite.pid) process.kill(vite.pid, "SIGTERM");
}