#!/usr/bin/env node
/**
 * Captures of the composer's footer row (#8107): a long message wraps over
 * the full width of the box while the controls sit below it, the + bottom-
 * left and the action bar bottom-right. Headless Chrome only.
 *
 *   node scripts/capture/composer-footer.mjs [--out DIR] [--port N]
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "docs", "verification", "assets", "composer-footer")));
const port = Number(arg("--port", "5368"));

const LONG_TEXT =
  "Walk me through the whole plan before you change anything: what you found in each file, " +
  "which one you would touch first, what the migration does to the existing rows, and how you " +
  "would roll it back if the first deploy shows a regression. Include the commands you expect to run.";

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
const notes = [];
try {
  const origin = `http://127.0.0.1:${port}`;
  const gallery = `${origin}/src/gallery/composer-footer.html`;
  await waitForServer(gallery);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CHROMIUM ? { executablePath: process.env.SAGAX_CHROMIUM } : { channel: "chrome" }) });
  // wide and narrow boxes: the field keeps the full width at both (#8107)
  const shots = [["long", 900, 760], ["narrow", 390, 342]];
  for (const [scheme, skin] of [["light", "daylight"], ["dark", "pulsatrix"]]) {
   for (const [shot, viewport, box] of shots) {
    const page = await browser.newPage({ viewport: { width: viewport, height: 560 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(120_000);
    await page.goto(`${gallery}?skin=${skin}&lang=en&w=${box}`, { waitUntil: "networkidle", timeout: 180_000 });
    await page.waitForSelector('[data-gallery-composer-footer] textarea');
    // type the long message the way a person does: native setter plus an input event
    await page.evaluate((text) => {
      const ta = document.querySelector("[data-gallery-composer-footer] textarea");
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      set.call(ta, text);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    }, LONG_TEXT);
    await page.waitForFunction(
      (text) => document.querySelector("[data-gallery-composer-footer] textarea")?.value === text,
      LONG_TEXT,
    );
    await page.waitForTimeout(400);
    const geo = await page.evaluate(() => {
      const ta = document.querySelector("[data-gallery-composer-footer] textarea");
      const row = document.querySelector("[data-composer-row]");
      const actions = document.querySelector("[data-composer-actions]");
      const plus = document.querySelector("[data-composer-plus]");
      const t = ta.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      const a = actions?.getBoundingClientRect();
      const p = plus?.getBoundingClientRect();
      return { taWidth: t.width, rowWidth: r.width, taBottom: t.bottom, actionsTop: a?.top ?? -1, plusTop: p?.top ?? -1, plusLeft: p?.left ?? -1, rowLeft: r.left };
    });
    // the field spans the box, the controls sit under it (#8107)
    if (geo.taWidth < geo.rowWidth * 0.85) throw new Error(`field not full width: ${JSON.stringify(geo)}`);
    if (geo.actionsTop < geo.taBottom - 2) throw new Error(`action bar not below the field: ${JSON.stringify(geo)}`);
    if (geo.plusTop < geo.taBottom - 2) throw new Error(`+ not in the footer row: ${JSON.stringify(geo)}`);
    if (Math.abs(geo.plusLeft - geo.rowLeft) > 24) throw new Error(`+ not bottom-left: ${JSON.stringify(geo)}`);
    const file = `${shot}-${scheme}.png`;
    await page.locator("[data-gallery-composer-footer]").screenshot({ path: join(outDir, file) });
    notes.push({ file, scheme, box: viewport, ...geo });
    await page.close();
   }
  }
  await writeFile(join(outDir, "notes.json"), JSON.stringify(notes, null, 2));
  console.log(`wrote ${notes.length} captures to ${outDir}`);
} finally {
  await browser?.close().catch(() => undefined);
  try {
    process.kill(vite.pid, "SIGTERM");
  } catch { /* already gone */ }
}