#!/usr/bin/env node
/**
 * Headless screenshots of the remote session card's Connexion row (the
 * isolated gallery remote-chat-cards.html, Playwright, no window): direct,
 * relayed and unmeasured, in the light and the dark skin, French. The
 * evidence lands under docs/screenshots/remote-card-connection/ and the page
 * docs/verification/remote-card-connection.md cites it.
 * Usage: node scripts/capture/remote-card-connection.mjs [--out DIR] [--port N]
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
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "remote-card-connection")));
const port = Number(arg("--port", "5295"));

const skins = [
  { id: "daylight", label: "light" },
  { id: "pulsatrix", label: "dark" },
];
const states = ["direct", "relay", "unmeasured"];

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
  const base = `http://127.0.0.1:${port}/src/gallery/remote-chat-cards.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}) });
  await mkdir(outDir, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  for (const skin of skins) {
    for (const state of states) {
      const query = `?skin=${skin.id}&lang=fr${state === "unmeasured" ? "" : `&latency=${state}`}`;
      await page.goto(`${base}${query}`, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-gallery-sample="remote-card"] [data-remote-field="connection"]', { timeout: 20_000 });
      const name = `connection-${state}-${skin.label}.png`;
      await page.locator('[data-gallery-sample="remote-card"] [data-remote-session-card]').first().screenshot({ path: join(outDir, name) });
      console.log(`wrote ${name}`);
    }
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}