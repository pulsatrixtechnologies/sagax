#!/usr/bin/env node
/**
 * The sidebar's wait notice (#9918): a wait's end notice as the server stores
 * it, in the bot's row and in a room's row (src/gallery/sidebar.html,
 * &waitnotice=1&rooms=1), light and dark, at 1440 (the sidebar in the window)
 * and at 390 (the narrow window, the sidebar drawn whole). Headless Chrome
 * only: no window opens.
 *
 *   node scripts/capture/sidebar-wait-notice.mjs --out DIR [--port N]
 *
 * SAGAX_VERIFY_BROWSER_CHROME overrides the Chrome binary.
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "sidebar-wait-notice"));
const port = Number(arg("--port") ?? 5473);
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
const widths = [1440, 390];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

// pnpm exec may resolve a linked workspace's binary against the caller's tree
// (a worktree's node_modules is a link to a shared one): run vite by path, in
// this tree, so the gallery serves this tree's files.
const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

try {
  const base = `http://127.0.0.1:${port}/src/gallery/sidebar.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: "chrome", ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}) });
  for (const width of widths) {
    for (const { id, label } of skins) {
      const context = await browser.newContext({ viewport: { width, height: width < 500 ? 640 : 1015 }, deviceScaleFactor: 2, serviceWorkers: "block" });
      const page = await context.newPage();
      await page.goto(`${base}?skin=${id}&lang=fr&rooms=1&waitnotice=1&width=368`, { waitUntil: "load" });
      await page.waitForSelector("[data-sidebar-bot-row]");
      await page.waitForTimeout(500);
      await page.locator("[data-gallery]").screenshot({ path: join(outDir, `sidebar-${width}-${label}.png`) });
      await context.close();
    }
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