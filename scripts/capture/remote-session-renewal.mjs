#!/usr/bin/env node
// Captures the two surfaces the remote session card's renewal touches: the
// chat's screen card (remote-screen-refused gallery, the real RemoteScreenCard)
// and the take-over window (computer-screens gallery, modal=remote), at 390 and
// 1440 px, French dark and English light. Headless only: no window, no focus
// taken, no server.
//
//   node scripts/capture/remote-session-renewal.mjs --out DIR --tag after [--port 5231]
//   (SAGAX_VERIFY_BROWSER_CHROME=<chrome binary> to use the installed Chrome)
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const out = resolve(arg("--out", resolve(root, "artifacts/captures/remote-session-renewal")));
const tag = arg("--tag", "after");
const port = Number(arg("--port", "5231"));
mkdirSync(out, { recursive: true });
const base = `http://127.0.0.1:${port}`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const vite = spawn(process.execPath, [resolve(root, "node_modules/vite/bin/vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } });
let viteLog = "";
vite.stdout?.on("data", (c) => { viteLog += c; });
vite.stderr?.on("data", (c) => { viteLog += c; });

const THEMES = [{ lang: "fr", skin: "pulsatrix", label: "fr-dark", scheme: "dark" }, { lang: "en", skin: "daylight", label: "en-light", scheme: "light" }];
const SIZES = [{ width: 1440, height: 1000 }, { width: 390, height: 1500 }];
const shots = [];
let browser;
try {
  for (const page_ of [`${base}/src/gallery/remote-screen-refused.html`, `${base}/src/gallery/computer-screens.html?modal=remote`]) {
    for (let i = 0; i < 120; i++) { try { const r = await fetch(page_); if (r.status < 500) break; } catch { /* not yet */ } await pause(400); }
  }
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });
  const errors = [];
  for (const theme of THEMES) {
    for (const size of SIZES) {
      const query = `skin=${theme.skin}&lang=${theme.lang}`;
      const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2, colorScheme: theme.scheme });
      page.on("pageerror", (e) => { errors.push(String(e)); });
      // the screen card in the chat: its screen poll never answers here, so the
      // card shows the state a session with no picture reaches
      await page.goto(`${base}/src/gallery/remote-screen-refused.html?${query}`, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-remote-screen-card]", { timeout: 30_000 });
      await pause(900);
      const card = resolve(out, `screen-card-${theme.label}-${size.width}-${tag}.png`);
      await page.screenshot({ path: card, fullPage: true });
      shots.push(card);
      // the take-over window the card opens
      await page.goto(`${base}/src/gallery/computer-screens.html?modal=remote&${query}`, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-remote-toolbar]", { timeout: 30_000 });
      await pause(900);
      const window_ = resolve(out, `takeover-window-${theme.label}-${size.width}-${tag}.png`);
      await page.screenshot({ path: window_ });
      shots.push(window_);
      await page.close();
    }
  }
  if (errors.length) console.error(`${errors.length} page error(s)`);
  console.log(shots.join("\n"));
} finally {
  if (browser) await browser.close();
  vite.kill("SIGTERM");
  if (vite.exitCode === null) await Promise.race([new Promise((r) => vite.once("exit", r)), new Promise((r) => setTimeout(r, 5_000))]);
  if (vite.exitCode === null) vite.kill("SIGKILL");
  if (vite.exitCode && vite.exitCode !== 0 && !viteLog.includes(String(port))) console.error(viteLog);
}