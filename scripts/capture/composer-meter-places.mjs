#!/usr/bin/env node
/**
 * Captures of the plan's place out of the bar and its limits switch
 * (#10518, review of #10552), from the gallery page in headless Chrome, at
 * phone and desktop widths. Each shot records what the rows out of the bar
 * hold, so an empty band is visible in the notes as well as the image.
 *
 *   node scripts/capture/composer-meter-places.mjs [--out DIR] [--port N]
 *     [--only a,b] [--prefix before-]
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
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "composer-meter-10385")));
const port = Number(arg("--port", "5391"));
const prefix = arg("--prefix", "");
const only = arg("--only", "").split(",").filter(Boolean);

/** The three states of the review, in the gallery's own words: the plan's
 * saved place, its limits switch, and the customize mode's hide. */
const STATES = [
  { name: "switch-off-above", query: "place=above&switch=off" },
  { name: "plan-hidden-above", query: "place=above&hide=usage" },
  { name: "switch-off-below", query: "place=below&switch=off" },
];
const WIDTHS = [
  { width: 390, height: 780 },
  { width: 1440, height: 780 },
];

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
  const gallery = `${origin}/src/gallery/composer-meter-redesign.html`;
  await waitForServer(gallery);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CHROMIUM ? { executablePath: process.env.SAGAX_CHROMIUM } : { channel: "chrome" }) });
  for (const shot of STATES.filter((each) => !only.length || only.includes(each.name))) {
    for (const { width, height } of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      page.setDefaultTimeout(120_000);
      await page.goto(`${gallery}?frame=1&layout=sagax&scheme=light&lang=fr&state=mid&${shot.query}`, { waitUntil: "networkidle", timeout: 180_000 });
      await page.waitForSelector("[data-composer-shell]");
      await page.waitForTimeout(600);
      const file = `${prefix}${shot.name}-${width}.webp`;
      await page.screenshot({ path: join(outDir, file), type: "webp", quality: 90 });
      const box = async (selector) => {
        const found = page.locator(selector).first();
        return (await found.count()) ? await found.boundingBox() : null;
      };
      notes.push({
        file,
        state: shot.name,
        width,
        aboveRow: await box("[data-composer-above-row]"),
        underRow: await box("[data-composer-under-row]"),
        bars: await page.locator("[data-composer-shell] [data-ui-movable]").count(),
      });
      await page.close();
    }
  }
  await writeFile(join(outDir, `${prefix}notes.json`), JSON.stringify(notes, null, 2));
  console.log(`wrote ${notes.length} captures to ${outDir}`);
} finally {
  await browser?.close().catch(() => undefined);
  try {
    process.kill(vite.pid, "SIGTERM");
  } catch { /* already gone */ }
}