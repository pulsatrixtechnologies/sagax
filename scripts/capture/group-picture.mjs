#!/usr/bin/env node
/**
 * Headless screenshots of a group's own picture (M-20261207-033, #6664;
 * src/gallery/group-picture.html): the real sidebar, group conversation and
 * group panel, a group of people with no bot open, with and without its
 * picture, light and dark, plus the Change / Remove menu and the view of
 * someone who may not rename the group. The picture is a made-up image this
 * script serves. Headless Chrome only: no window opens.
 * Usage: node scripts/capture/group-picture.mjs [--out DIR] [--port N] [--lang en|fr]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "artifacts", "group-picture"));
const port = Number(arg("--port") ?? 5367);
const lang = arg("--lang") ?? "en";
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];

// a made-up crest: a sky, a sun and two hills, never anyone's photo or logo
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb45e"/><stop offset="1" stop-color="#ff6f61"/></linearGradient></defs>
<rect width="256" height="256" fill="url(#sky)"/><circle cx="168" cy="96" r="38" fill="#fff4d6"/>
<path d="M0 210 L80 120 L140 190 L190 140 L256 210 L256 256 L0 256 Z" fill="#2f4858"/>
<path d="M0 232 L70 176 L128 224 L196 180 L256 230 L256 256 L0 256 Z" fill="#1d2f3a"/></svg>`;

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
  const base = `http://127.0.0.1:${port}/src/gallery/group-picture.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(120_000);
  page.on("pageerror", (error) => { console.error("pageerror", error.message); });
  await page.route("**/api/attachments/gallery-crew.png", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: PICTURE }));
  const open = async (query) => {
    await page.goto(`${base}?${query}&lang=${lang}`, { waitUntil: "load" });
    await page.waitForSelector('[data-testid="group-panel"]');
    await page.evaluate(() => document.fonts.ready);
    // the panel's slide and the images' load end well before this
    await page.waitForTimeout(1200);
  };
  const shoot = async (file, locator) => {
    await (locator ?? page).screenshot({ path: join(outDir, file) });
    console.log(file);
  };
  for (const { id, label } of skins) {
    for (const picture of ["0", "1"]) {
      const state = picture === "1" ? "with-picture" : "without-picture";
      await open(`skin=${id}&picture=${picture}`);
      await shoot(`window-${state}-${label}-${lang}.png`);
      await shoot(`sidebar-${state}-${label}-${lang}.png`, page.locator('[data-sidebar-group-row="crew"]').first());
      await shoot(`header-${state}-${label}-${lang}.png`, page.locator(".content-topbar").first());
      await shoot(`panel-${state}-${label}-${lang}.png`, page.locator('[data-testid="group-panel"]'));
    }
    // the owner's menu on a group with a picture
    await open(`skin=${id}&picture=1`);
    await page.locator("[data-group-picture-button]").click();
    await page.waitForSelector('[role="menu"]');
    await shoot(`panel-menu-${label}-${lang}.png`, page.locator('[data-testid="group-panel"]'));
    // someone who may not rename the group: the picture, nothing to click
    await open(`skin=${id}&picture=1&owner=0`);
    await shoot(`panel-not-owner-${label}-${lang}.png`, page.locator('[data-testid="group-panel"]'));
  }
} catch (error) {
  console.error(error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  try { process.kill(-vite.pid, "SIGTERM"); } catch { /* already gone */ }
}
