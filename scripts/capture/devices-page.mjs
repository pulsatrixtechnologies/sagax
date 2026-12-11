#!/usr/bin/env node
/**
 * Headless screenshots of the Devices page (#6086), before and after, in the
 * dark and the light skin, in French and in English (Playwright, no window).
 *
 * before: what Settings > Permissions > My devices held for the person's devices until now, the
 *         compact device list under "Your computer" (the gallery's settings-2e).
 *         Run this stage on the tree before the change: the same gallery draws
 *         the row that took the list's place afterwards.
 * after:  the same information on one Devices page (its list with the phones
 *         paired to this computer and the sessions devices hold, the way to add
 *         a device, remote access), the row Settings > Permissions > My devices keeps instead of
 *         the list, and the page's other states: the "Pairing code" way to add
 *         a device, Simple mode, a browser on a solo server, the desktop app
 *         on an organization server, a failed switch, and the sidebar button.
 *
 * Usage: node scripts/capture/devices-page.mjs [--stage before|after]
 *                                                   [--out DIR] [--port N]
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const stage = arg("--stage", "after");
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "devices-page")));
const port = Number(arg("--port", "5193"));
if (stage !== "before" && stage !== "after") throw new Error(`--stage must be before or after, got ${stage}`);
if (port === 5173) throw new Error("port 5173 belongs to the app's own dev server");

/** The gallery page and the samples this stage shoots. */
const SHOTS = {
  before: {
    page: "settings-2e.html",
    wait: "[data-my-device]",
    shots: [["[data-computer-panel]", "computer"]],
  },
  after: {
    page: "devices-page.html",
    wait: "[data-devices-page]",
    shots: [
      ['[data-gallery-sample="devices"]', "devices"],
      ['[data-gallery-sample="devices"] [data-devices-list]', "devices-list"],
      ['[data-gallery-sample="computer"]', "computer"],
      // the other way to add a device, picked on the page's own control
      ['[data-gallery-sample="devices"] [data-settings-group="devicesAdd"]', "devices-code", { click: '[data-add-device-method] [role="radio"]:nth-of-type(2)' }],
      ['[data-gallery-sample="devices"]', "devices-simple", { view: "simple" }],
      ['[data-gallery-sample="devices"]', "devices-browser", { view: "browser", ready: "[data-add-device-desktop-only]" }],
      ['[data-gallery-sample="devices"]', "devices-organization", { view: "organization" }],
      ['[data-gallery-sample="devices"]', "devices-error", {
        view: "error",
        click: '[data-settings-row="remoteAccess"] [role="switch"]',
        ready: '[data-devices-page] [role="alert"]',
      }],
      ['[data-gallery-sample="sidebar"]', "devices-sidebar", { ready: '[data-phone-status="connected"]' }],
    ],
  },
}[stage];

async function waitForServer(url, ms = 180_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { const res = await fetch(url); if (res.status < 500) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Vite gallery did not start at ${url}`);
}

const entry = join(root, "src", "gallery", SHOTS.page);
if (!existsSync(entry)) throw new Error(`${SHOTS.page} is not in the gallery yet (stage ${stage})`);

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
  const base = `http://127.0.0.1:${port}/src/gallery/${SHOTS.page}`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  // never a window: the installed Chrome, headless, unless another binary is named
  browser = await chromium.launch(process.env.SAGAX_CHROMIUM ? { executablePath: process.env.SAGAX_CHROMIUM, headless: true } : { channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1000, height: 1200 }, deviceScaleFactor: 2 });
  for (const lang of ["fr", "en"]) {
    for (const [skin, label] of [["pulsatrix", "dark"], ["daylight", "light"]]) {
      // The gallery polls a little (the desktop bridge every 15 s), so the
      // network never goes idle: wait for the rows themselves instead.
      let shown = null;
      for (const [selector, name, state = {}] of SHOTS.shots) {
        // a shot of another state of the page loads that state; the others share one load
        const view = state.view ?? "";
        if (shown !== view || state.click) {
          await page.goto(`${base}?skin=${skin}&lang=${lang}${view ? `&view=${view}` : ""}`, { waitUntil: "domcontentloaded" });
          await page.waitForSelector(SHOTS.wait, { timeout: 60_000 });
          await page.waitForSelector("[data-my-device]", { timeout: 60_000 });
          await page.evaluate(() => document.fonts.ready);
          shown = state.click ? null : view;
        }
        if (state.click) {
          await page.locator(state.click).first().click();
        }
        if (state.ready) await page.locator(state.ready).first().waitFor();
        const block = page.locator(selector).first();
        await block.waitFor();
        await block.screenshot({ path: join(outDir, `${stage}-${name}-${lang}-${label}.png`) });
        console.log(`wrote ${stage}-${name}-${lang}-${label}.png`);
      }
    }
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
  if (vite.exitCode === null) await Promise.race([new Promise((r) => vite.once("exit", r)), new Promise((r) => setTimeout(r, 5_000))]);
  if (vite.exitCode === null) vite.kill("SIGKILL");
  if (vite.exitCode && vite.exitCode !== 0 && !viteLog.includes(String(port))) console.error(viteLog);
}
