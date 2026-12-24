#!/usr/bin/env node
/**
 * The wait-notice review fixes (#9918): the sidebar's expired and non-file
 * notices and the conversation's bubble, in the reader's language. Headless
 * Chrome only: no window opens. Copied from sidebar-wait-notice.mjs.
 *
 *   node scripts/capture/wait-notice-fix.mjs --out DIR [--port N]
 *
 * SAGAX_VERIFY_BROWSER_CHROME overrides the Chrome binary.
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "wait-notice-fix"));
const port = Number(arg("--port") ?? 5479);
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

try {
  const sidebarBase = `http://127.0.0.1:${port}/src/gallery/sidebar.html`;
  const bubbleBase = `http://127.0.0.1:${port}/src/gallery/messaged-line.html`;
  await waitForServer(sidebarBase);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: "chrome", ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}) });
  for (const scenario of ["expired", "nonfile"]) {
    for (const { id, label } of skins) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1015 }, deviceScaleFactor: 2, serviceWorkers: "block" });
      const page = await context.newPage();
      await page.goto(`${sidebarBase}?skin=${id}&lang=fr&rooms=1&waitnotice=${scenario}&width=368`, { waitUntil: "load" });
      await page.waitForSelector("[data-sidebar-bot-row]");
      await page.waitForTimeout(500);
      await page.locator("[data-gallery]").screenshot({ path: join(outDir, `sidebar-${scenario}-1440-${label}.png`) });
      await context.close();
    }
  }
  // the conversation's bubble: the real ChatView on the messaged-line gallery
  for (const { id, label } of skins) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 760 }, deviceScaleFactor: 2, serviceWorkers: "block" });
    const page = await context.newPage();
    await page.goto(`${bubbleBase}?skin=${id}&lang=fr&n=2`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-gallery-messaged-line]");
    await page.waitForTimeout(500);
    await page.locator("[data-gallery-messaged-line]").screenshot({ path: join(outDir, `bubble-1440-${label}.png`) });
    await context.close();
  }
  await browser.close();
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  try { process.kill(-vite.pid, "SIGTERM"); } catch { vite.kill("SIGTERM"); }
}