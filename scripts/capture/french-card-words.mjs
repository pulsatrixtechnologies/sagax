#!/usr/bin/env node
/**
 * #10382: headless screenshots of the two cards that still read English on a
 * French interface: the attachment chip's failed-upload reason (gallery
 * attachment-uploads) and an approval card's recurring fact labels (gallery
 * approval-cards). Real Chrome, no window; light skin, French, 390 and 1440
 * wide. Run once per side with --tag before|after into the same folder.
 * Usage: node scripts/capture/french-card-words.mjs [--out DIR] [--port N] [--tag before|after]
 * Files: upload-reason-<width>-<tag>.png, fact-labels-<width>-<tag>.png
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
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "french-card-words-10382")));
const port = Number(arg("--port", "5392"));
const tag = arg("--tag", "after");
const PAGES = [
  { page: "attachment-uploads", wait: "text=synthetic-report.pdf", name: "upload-reason" },
  { page: "approval-cards", wait: "text=acme_desk_query_schedule", name: "fact-labels" },
];
const WIDTHS = [390, 1440];

async function waitForServer(url, ms = 120_000) {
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
  await waitForServer(`http://127.0.0.1:${port}/src/gallery/attachment-uploads.html`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const { page, wait, name } of PAGES) {
    for (const width of WIDTHS) {
      const view = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2 });
      await view.goto(`http://127.0.0.1:${port}/src/gallery/${page}.html?lang=fr&skin=daylight`, { waitUntil: "load" });
      await view.waitForSelector(wait);
      await view.waitForTimeout(400);
      const file = join(outDir, `${name}-${width}-${tag}.png`);
      await view.screenshot({ path: file, fullPage: true });
      await view.close();
      console.log(`wrote ${file}`);
    }
  }
} finally {
  await browser?.close();
  vite.kill();
}