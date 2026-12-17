#!/usr/bin/env node
/**
 * Headless screenshots of the personal switch "Hide bot avatars in the
 * sidebar" (off by default). The real AppSidebar on the tight-list cast
 * (gallery src/gallery/app-shell-sidebar.html, src/gallery/tight-list-scene.ts:
 * bots at work, waiting on the person, a teammate wait, unread), cut to the
 * sidebar, before (switch off) and after (switch on), in the default density
 * and in Minimal (tight); then the Settings row (src/gallery/personalize-rows.html).
 * Light and dark, French and English. Headless Chrome only: no window opens.
 * Next to the PNGs, capture.json says what the DOM holds: rows with an
 * avatar, rows with the dot slot, the dots shown.
 * Usage: node scripts/capture/sidebar-hide-avatars.mjs [--out DIR] [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "verification", "assets", "sidebar-hide-avatars"));
const port = Number(arg("--port") ?? 5393);
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
const KEY = "sagax.hideSidebarAvatars.v1";

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

/** What the sidebar holds, read in the browser. */
function readRows() {
  const rows = [...document.querySelectorAll('aside[data-sidebar] [data-sidebar-bot-row][role="button"]')];
  return {
    density: document.querySelector("aside[data-sidebar]")?.getAttribute("data-sidebar-density") ?? null,
    rows: rows.length,
    withAvatar: rows.filter((row) => row.querySelector("[data-sidebar-row-avatar]")).length,
    withDotSlot: rows.filter((row) => row.querySelector("[data-sidebar-row-dot]")).length,
    dots: rows.flatMap((row) => [...row.querySelectorAll("[data-sidebar-row-dot] > *")].map((dot) => dot.getAttribute("data-testid") ?? (dot.hasAttribute("data-sidebar-step-failed") ? "step-failed" : "other"))),
    rowHeights: [...new Set(rows.map((row) => Math.round(row.getBoundingClientRect().height)))],
  };
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
  detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
const notes = [];
try {
  const shell = `http://127.0.0.1:${port}/src/gallery/app-shell-sidebar.html`;
  const settings = `http://127.0.0.1:${port}/src/gallery/personalize-rows.html`;
  await waitForServer(shell);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });
  for (const { id, label } of skins) {
    for (const lang of ["fr", "en"]) {
      for (const density of ["comfortable", "tight"]) {
        for (const [prefix, on] of [["before", false], ["after", true]]) {
          const context = await browser.newContext({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2 });
          // the switch set before any page script reads it
          await context.addInitScript(([key, value]) => { try { localStorage.setItem(key, value); } catch { /* no storage */ } }, [KEY, on ? "on" : "off"]);
          const page = await context.newPage();
          page.setDefaultTimeout(60_000);
          page.on("pageerror", (error) => { console.error("pageerror", error.message); });
          // "load", not "networkidle": the shell keeps its live requests open
          await page.goto(`${shell}?skin=${id}&lang=${lang}&density=${density}&cast=tight`, { waitUntil: "load", timeout: 300_000 });
          // some rows sit in folded sections: wait for one that shows
          await page.waitForFunction(() => [...document.querySelectorAll('aside[data-sidebar] [data-sidebar-bot-row][role="button"]')].some((row) => row.getBoundingClientRect().height > 0), undefined, { timeout: 300_000 });
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(600);
          const name = `${prefix}-${density}-${label}-${lang}.png`;
          await page.locator("aside[data-sidebar]").screenshot({ path: join(outDir, name) });
          const dom = await page.evaluate(readRows);
          notes.push({ file: name, switch: on ? "on" : "off", ...dom });
          console.log(name, JSON.stringify(dom));
          await context.close();
        }
      }
      // the Settings row, switch on, in the Sidebar group of More appearance
      const context = await browser.newContext({ viewport: { width: 760, height: 360 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await page.goto(`${settings}?skin=${id}&lang=${lang}&group=sidebar&on=hideSidebarAvatars`, { waitUntil: "load", timeout: 300_000 });
      await page.waitForSelector('[data-settings-row="personalize.hideSidebarAvatars"]');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      const name = `settings-row-${label}-${lang}.png`;
      await page.locator("[data-gallery-personalize] > div").screenshot({ path: join(outDir, name) });
      console.log(name);
      await context.close();
    }
  }
  await writeFile(join(outDir, "capture.json"), `${JSON.stringify(notes, null, 2)}\n`);
} finally {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid); } catch { /* already gone */ }
  if (process.exitCode && log.trim()) console.error(log.slice(-2000));
}
