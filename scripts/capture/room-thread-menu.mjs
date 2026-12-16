#!/usr/bin/env node
/**
 * [D-20261215-024] mockup A: headless screenshots of a room thread's
 * Close/Reopen row (src/gallery/context-menus.html?thread=<state>): none (the
 * owner does not offer it), success (an open thread), loading (the patch in
 * flight, the row turns), error (the thread works: Close greyed, "Stop it
 * first") and closed (Reopen instead), light and dark. Real Chrome headless
 * (channel "chrome"), DPR 2, no window; the gallery answers /api itself.
 * Usage: node scripts/capture/room-thread-menu.mjs [--out DIR] [--port N]
 * Files: app-menu-a-<state>-<light|dark>.png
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
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "room-thread-menu")));
const port = Number(arg("--port", "5391"));
const skins = [{ id: "pulsatrix-light", label: "light" }, { id: "pulsatrix", label: "dark" }];
const states = ["none", "success", "loading", "error", "closed", "reopening"];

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
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/context-menus.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const skin of skins) {
    for (const state of states) {
      const page = await browser.newPage({ viewport: { width: 640, height: 620 }, deviceScaleFactor: 2, colorScheme: skin.label });
      page.on("pageerror", (error) => console.error("page error:", error.stack));
      await page.goto(`${base}?thread=${state}&skin=${skin.id}&lang=fr`, { waitUntil: "networkidle", timeout: 180_000 });
      await page.waitForSelector('[role="menu"]', { timeout: 30_000 });
      if (state === "loading" || state === "reopening") {
        // the patch never settles in the gallery: the row keeps turning
        const item = state === "loading" ? "close-thread" : "reopen-thread";
        await page.click(`[data-thread-menu-item="${item}"]`);
        await page.waitForTimeout(300);
      }
      await page.waitForTimeout(600);
      const file = join(outDir, `app-menu-a-${state}-${skin.label}.png`);
      await page.screenshot({ path: file });
      console.log("wrote", file);
      await page.close();
    }
  }
} finally {
  await browser?.close().catch(() => {});
  vite.kill("SIGTERM");
}