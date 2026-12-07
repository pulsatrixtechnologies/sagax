#!/usr/bin/env node
/**
 * Headless screenshots of a person's right panel and their profile page beside the bot panel they follow
 * (M-20261207-002, M-20261207-003, D-20261207-003; src/gallery/person-profile.html): the bot panel (the reference),
 * a colleague's panel on each tab, your own panel, a colleague's profile page and your own My profile. Light and
 * dark. Headless Chrome only: no window opens.
 * Usage: node scripts/capture/person-profile.mjs [--out DIR] [--port N] [--prefix before|after] [--scenes a,b] [--lang en|fr]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "artifacts", "person-profile"));
const port = Number(arg("--port") ?? 5361);
const prefix = arg("--prefix") ?? "after";
const lang = arg("--lang") ?? "en";
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
const SCENES = {
  bot: { query: "scene=bot", panel: "[data-panel-bot]", width: 1280 },
  person: { query: "scene=person", panel: "[data-person-panel]", width: 1280 },
  "person-library": { query: "scene=person&tab=library", panel: "[data-person-panel]", width: 1280 },
  "person-achievements": { query: "scene=person&tab=achievements", panel: "[data-person-panel]", width: 1280 },
  self: { query: "scene=self", panel: "[data-person-panel]", width: 1280 },
  // a page is taken whole: a window tall enough for all of it
  page: { query: "scene=page", panel: "[data-profile-frame]", width: 1100, height: 1700 },
  myprofile: { query: "scene=myprofile", panel: "[data-profile-frame]", width: 1100, height: 1500 },
};
const scenes = (arg("--scenes") ?? Object.keys(SCENES).join(",")).split(",");

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
  // its own process group: pnpm starts vite as a grandchild, and stopping the group stops them all
  detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/person-profile.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(120_000);
  page.on("pageerror", (error) => { console.error("pageerror", error.message); });
  for (const { id, label } of skins) {
    for (const name of scenes) {
      const scene = SCENES[name];
      if (!scene) throw new Error(`unknown scene ${name}`);
      await page.setViewportSize({ width: scene.width, height: scene.height ?? 900 });
      await page.goto(`${base}?${scene.query}&skin=${id}&lang=${lang}`, { waitUntil: "load" });
      await page.waitForSelector(scene.panel);
      await page.evaluate(() => document.fonts.ready);
      // the panel's spring and the cards' rise end well before this
      await page.waitForTimeout(900);
      const file = `${prefix}-${name}-${label}-${lang}.png`;
      await page.locator(scene.panel).first().screenshot({ path: join(outDir, file) });
      console.log(file);
    }
  }
} catch (error) {
  console.error(error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  try { process.kill(-vite.pid, "SIGTERM"); } catch { /* already gone */ }
}
