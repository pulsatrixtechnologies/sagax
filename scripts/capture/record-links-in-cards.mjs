#!/usr/bin/env node
/**
 * Headless screenshots of a record reference on a card (gallery
 * record-links-in-cards, real Chrome, no window): for each surface (the
 * question card, the approval request, a command to approve (its words
 * whole, a record it names beside them), the card pinned above the message
 * field, Today's detail), the card under the conversation's bubble naming
 * the same record, then the same scene with the record window opened from
 * the card's reference. Light and dark, English and French.
 * Usage: node scripts/capture/record-links-in-cards.mjs [--out DIR] [--port N]
 * Files: record-links-<surface>-<en|fr>-<light|dark>-<card|open>.png
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(root, "proof", "record-links-in-cards")));
const port = Number(arg("--port", "5467"));

async function waitForServer(url, ms = 180_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Vite gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/record-links-in-cards.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 }, deviceScaleFactor: 2 });
  for (const surface of ["question", "approval", "command", "pinned", "today"]) {
    for (const lang of ["en", "fr"]) {
      for (const [name, skin] of [["light", "pulsatrix-light"], ["dark", "pulsatrix"]]) {
        await page.goto(`${base}?lang=${lang}&skin=${skin}&surface=${surface}`);
        const chip = page.locator(`[data-surface="${surface}"] [data-record-link]`).last();
        await chip.waitFor();
        await page.waitForTimeout(500);
        const file = `record-links-${surface}-${lang}-${name}`;
        await page.screenshot({ path: join(outDir, `${file}-card.png`) });
        // nothing of the record is read before the pointer or the click
        const before = await page.evaluate(() => window.__recordReads.length);
        await chip.click();
        await page.waitForSelector('[data-record-window][data-record-state="card"]', { timeout: 30_000 });
        await page.waitForTimeout(900);
        await page.screenshot({ path: join(outDir, `${file}-open.png`) });
        const state = await page.evaluate(() => ({ decisions: window.__decisions.length, reads: window.__recordReads.length }));
        console.log(`wrote ${file}-card.png and ${file}-open.png (record reads before the click: ${before}, after: ${state.reads}; card answers sent: ${state.decisions})`);
      }
    }
  }
} finally {
  await browser?.close();
  vite.kill();
}
