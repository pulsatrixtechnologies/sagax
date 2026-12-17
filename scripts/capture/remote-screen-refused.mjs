#!/usr/bin/env node
/**
 * Headless screenshots of the remote screen card's refused states (mockup B,
 * D-20261216-019): the denied Mac screen and the Wayland read-only screen in
 * the chat, dark (pulsatrix) and light (daylight). No window, no server: the
 * gallery page answers fetch itself.
 * Usage: node scripts/capture/remote-screen-refused.mjs [--out DIR] [--port N] [--lang fr]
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
const outDir = resolve(arg("--out", join(root, "docs", "verification", "assets", "remote-screen-refused")));
const port = Number(arg("--port", "5293"));
const lang = arg("--lang", "fr");

const skins = [
  { id: "pulsatrix", label: "dark" },
  { id: "daylight", label: "light" },
];
const samples = ["screen-denied", "screen-read-only"];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { const res = await fetch(url); if (res.status < 500) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Vite gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let viteLog = "";
vite.stdout?.on("data", (c) => { viteLog += c; });
vite.stderr?.on("data", (c) => { viteLog += c; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/remote-screen-refused.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CHROMIUM ? { executablePath: process.env.SAGAX_CHROMIUM } : { channel: "chrome" }) });
  const page = await browser.newPage({ viewport: { width: 720, height: 1100 }, deviceScaleFactor: 2 });
  for (const { id, label } of skins) {
    await page.goto(`${base}?skin=${id}&lang=${lang}`, { waitUntil: "networkidle" });
    for (const name of samples) {
      await page.waitForSelector(`[data-gallery-sample="${name}"] [data-remote-screen-card]`, { timeout: 30_000 });
      await page.waitForTimeout(500);
      const path = join(outDir, `${name}-${label}.png`);
      // the card re-renders while its poll fails, so the node detaches: clip
      // the page instead of shooting the element
      const box = await page.locator(`[data-gallery-sample="${name}"]`).boundingBox();
      if (!box) throw new Error(`sample ${name} has no box`);
      await page.screenshot({ path, clip: box, fullPage: true });
      console.log(`wrote ${path}`);
    }
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
  if (vite.exitCode === null) await Promise.race([new Promise((r) => vite.once("exit", r)), new Promise((r) => setTimeout(r, 5_000))]);
  if (vite.exitCode === null) vite.kill("SIGKILL");
  if (vite.exitCode && vite.exitCode !== 0 && !viteLog.includes(String(port))) console.error(viteLog);
}