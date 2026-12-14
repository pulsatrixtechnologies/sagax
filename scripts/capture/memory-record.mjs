#!/usr/bin/env node
/**
 * Headless screenshots of a memory record in the side panel.
 * Chromium, channel chrome, no window. Never port 5173.
 * Usage: node scripts/capture/memory-record.mjs
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = resolve(join(root, "docs", "screenshots", "memory-record"));
const port = 5372;
const skins = [{ id: "pulsatrix-light", label: "light" }, { id: "pulsatrix", label: "dark" }];
const states = ["sentences", "open", "edit", "saved", "menu", "changes"];
const langs = ["en", "fr"];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error("gallery did not start");
}

const viteBin = join(root, "node_modules", "vite", "bin", "vite.js");
const vite = spawn(process.execPath, [viteBin, "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
  detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/memory-record.html`;
  await waitForServer(base);
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const shots = [
    ...langs.flatMap((lang) => skins.flatMap((skin) => states.map((name) => ({ lang, skin, name, width: 1440, height: 900 })))),
    { lang: "en", skin: skins[0], name: "narrow", width: 800, height: 900 },
  ];
  for (const shot of shots) {
    const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: 1 });
    const query = new URLSearchParams({ skin: shot.skin.id, lang: shot.lang, state: shot.name === "narrow" ? "narrow" : shot.name });
    await page.goto(`${base}?${query}`, { waitUntil: "load" });
    await page.waitForSelector('[data-gallery-ready="1"]', { timeout: 20_000 });
    await page.waitForSelector("[data-memory-record-panel]");
    await page.screenshot({ path: join(outDir, `record-${shot.name}-${shot.lang}-${shot.skin.label}.png`) });
    await page.close();
  }
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (log) console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (vite.pid) {
    try { process.kill(-vite.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}
