#!/usr/bin/env node
/** Headless captures for the remote bar in the take-over window
 * (computer-screens gallery, modal=remote). No window. Not port 5173. */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const outDir = resolve(arg("--out") ?? join(root, "docs", "verification", "assets", "remote-takeover-bar"));
const port = Number(arg("--port") ?? 5376);
if (port === 5173) throw new Error("port 5173 is reserved");

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error("gallery did not start");
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root,
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, NODE_ENV: "development" },
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/computer-screens.html`;
  await waitForServer(base);
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const states = [
    { name: "all-caps", query: "modal=remote&caps=screens,clip,audio" },
    { name: "no-caps", query: "modal=remote" },
  ];
  for (const lang of ["fr", "en"]) {
    for (const state of states) {
      await page.goto(`${base}?${state.query}&skin=pulsatrix&lang=${lang}`, { waitUntil: "load" });
      await page.waitForSelector("[data-remote-toolbar]", { timeout: 20_000 });
      await page.screenshot({ path: join(outDir, `remote-bar-${state.name}-${lang}.png`) });
    }
  }
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}