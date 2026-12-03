#!/usr/bin/env node
/**
 * Headless screenshots of My profile's galleries (src/gallery/my-profile-*.html), to be placed beside the approved
 * mock-up's captures (version 12): every shot at 1280, 700 and 390 px wide, in a dark (pulsatrix) and a light
 * (daylight) skin, in English and French. Each gallery lists its shots below; a page lot adds its own gallery there.
 * Every shot is also checked: no horizontal scroll of the page, and an open menu stays inside the window (8px from
 * its edges) and inside the frame's column; the findings go to checks.json beside the images, and the script exits
 * non-zero when one fails. Headless Chrome only (Playwright, channel chrome): no window opens.
 * A shot's `click` presses that control first (a row's "⋯"), as a person would; `wait` is what it must show (a shot
 * that never shows it is a finding); `height` is the window's height for that one shot.
 * Usage: node scripts/capture/my-profile.mjs [--out DIR] [--port N] [--prefix after] [--gallery blocks] [--shot NAME]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser instead of Chrome)
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "my-profile"));
const port = Number(arg("--port") ?? 5294);
const prefix = arg("--prefix") ?? "after";
const only = arg("--gallery");
const onlyShot = arg("--shot");
const skins = [{ id: "pulsatrix", label: "dark" }, { id: "daylight", label: "light" }];
const langs = ["en", "fr"];
const viewports = [{ width: 1280, height: 900 }, { width: 700, height: 900 }, { width: 390, height: 844 }];

/** Each gallery: its page, what it is ready on, and its shots (a query, and a menu that must be open). */
const GALLERIES = {
  blocks: {
    page: "my-profile-blocks.html",
    ready: "[data-profile-frame]",
    shots: [
      { name: "blocks", query: "view=blocks" },
      { name: "blocks-menu-toolbar", query: "view=blocks&menu=toolbar", menu: "[data-gallery-menu] > [role=menu]" },
      { name: "blocks-menu-row", query: "view=blocks", click: "[data-gallery-row-more]", menu: "[data-anchored-menu]" },
      { name: "blocks-menu-primary", query: "view=blocks&menu=primary", menu: "[data-gallery-new] > [role=menu]" },
      { name: "blocks-empty", query: "view=empty" },
      { name: "blocks-banner", query: "view=banner" },
    ],
  },
  // Routines, the List and the Run logs (#6181): the real page on the real reducer, in the profile's frame
  routines: {
    page: "my-profile-routines.html",
    ready: "[data-page-header]",
    height: 1500,
    shots: [
      { name: "routines", query: "view=routines&away=1" },
      { name: "routines-menu-toolbar", query: "view=routines&menu=more&org=1&wake=1&limit=1", menu: "[data-automations-menu] > [role=menu]" },
      { name: "routines-menu-row", query: "view=routines", click: "[data-routine-row-more]", menu: "[data-anchored-menu]" },
      { name: "routines-menu-new", query: "view=routines&menu=new", menu: "[data-routines-new] > [role=menu]" },
      { name: "routines-group-bot", query: "view=routines&group=bot" },
      { name: "routines-group-folder", query: "view=routines&group=folder" },
      { name: "routines-empty", query: "view=routines&empty=1" },
      { name: "routines-logs", query: "view=routines-logs&run=x-backup", wait: "[data-run-log-detail]" },
      // a long report opened in place: whole, down to the table that ends it (the record keeps 2,000 characters)
      { name: "routines-logs-report", query: "view=routines-logs&run=x-brief", wait: "[data-run-log-detail] [data-run-result] table", height: 2400 },
      { name: "routines-logs-menu-toolbar", query: "view=routines-logs&menu=more&org=1", menu: "[data-logs-menu] > [role=menu]" },
      { name: "routines-logs-empty", query: "view=routines-logs&empty=1" },
    ],
  },
};

async function waitForServer(url, ms = 180_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

/** In the page: what a shot must not show (a horizontal scroll, a menu past the window's or the column's edge). */
const CHECK = (menuSelector) => {
  const problems = [];
  const view = { width: document.documentElement.clientWidth, height: window.innerHeight };
  if (document.documentElement.scrollWidth > view.width + 1) problems.push(`the page scrolls sideways (${document.documentElement.scrollWidth} > ${view.width})`);
  const scroller = document.querySelector("[data-profile-frame-scroll]");
  if (scroller && scroller.scrollWidth > scroller.clientWidth + 1) problems.push(`the frame scrolls sideways (${scroller.scrollWidth} > ${scroller.clientWidth})`);
  if (menuSelector) {
    const menu = document.querySelector(menuSelector);
    if (!menu) problems.push(`no open menu (${menuSelector})`);
    else {
      const box = menu.getBoundingClientRect();
      if (box.left < 8 || box.right > view.width - 8) problems.push(`the menu leaves the window: ${Math.round(box.left)} to ${Math.round(box.right)} of ${view.width}`);
      const column = document.querySelector("[data-profile-frame-column]")?.getBoundingClientRect();
      if (column && (box.left < column.left - 0.5 || box.right > column.right + 0.5)) problems.push(`the menu leaves the column: ${Math.round(box.left)} to ${Math.round(box.right)}, column ${Math.round(column.left)} to ${Math.round(column.right)}`);
    }
  }
  return problems;
};

let browser;
const findings = [];
try {
  await waitForServer(`http://127.0.0.1:${port}/src/gallery/${GALLERIES.blocks.page}`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });
  for (const [id, gallery] of Object.entries(GALLERIES)) {
    if (only && only !== id) continue;
    for (const viewport of viewports) {
      for (const skin of skins) {
        // a gallery of long views asks for a taller window, so a shot shows the whole view
        const context = await browser.newContext({ viewport: gallery.height ? { ...viewport, height: gallery.height } : viewport, deviceScaleFactor: 2, colorScheme: skin.label === "dark" ? "dark" : "light" });
        const page = await context.newPage();
        page.on("pageerror", (error) => findings.push({ shot: id, problem: `page error: ${error.message}` }));
        for (const lang of langs) {
          for (const shot of gallery.shots) {
            if (onlyShot && onlyShot !== shot.name) continue;
            const name = `${prefix}-${shot.name}-${viewport.width}-${skin.label}-${lang}`;
            // a shot of one long view asks for its own height
            await page.setViewportSize({ width: viewport.width, height: shot.height ?? gallery.height ?? viewport.height });
            await page.goto(`http://127.0.0.1:${port}/src/gallery/${gallery.page}?${shot.query}&skin=${skin.id}&lang=${lang}`, { waitUntil: "load" });
            await page.waitForSelector(gallery.ready, { timeout: 60_000 });
            if (shot.click) await page.locator(shot.click).first().click();
            if (shot.menu) await page.waitForSelector(shot.menu, { timeout: 10_000 }).catch(() => {});
            // a shot that never reached its state is a finding, never a picture saved as if it were right
            if (shot.wait) await page.waitForSelector(shot.wait, { timeout: 10_000 }).catch(() => findings.push({ shot: name, problem: `never showed ${shot.wait}` }));
            await page.waitForTimeout(400);
            await page.screenshot({ path: join(outDir, `${name}.png`) });
            for (const problem of await page.evaluate(CHECK, shot.menu ?? null)) findings.push({ shot: name, problem });
          }
        }
        await context.close();
      }
    }
  }
  await writeFile(join(outDir, `${prefix}-checks.json`), `${JSON.stringify({ findings }, null, 2)}\n`);
  console.log(`screenshots in ${outDir}; ${findings.length} finding(s)`);
  for (const finding of findings) console.error(`${finding.shot}: ${finding.problem}`);
  if (findings.length) process.exitCode = 1;
} catch (error) {
  console.error(error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
