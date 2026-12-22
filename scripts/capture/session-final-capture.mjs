#!/usr/bin/env node
/**
 * Headless screenshots of the end of a session that worked on a screen
 * (#9883, gallery session-final-capture, Playwright with Chrome, no window):
 * the thread's one final-capture row, then the full image opened in the
 * viewer after clicking the row. English, light and dark skins.
 * Usage: node scripts/capture/session-final-capture.mjs [--out DIR] [--port N] [--mode before|after]
 * Files: <mode>-<label>.png
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

/** A plain PNG of the mock desktop, so the row's <img> and the viewer's load
 * real pixels (the gallery page has no image server of its own). */
function mockDesktopPng(width = 640, height = 400) {
  const crcTable = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crcInput = Buffer.concat([Buffer.from(type, "ascii"), data]);
    let crc = 0xffffffff;
    for (const byte of crcInput) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
    return Buffer.concat([head, data, tail]);
  };
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      // a dark desktop with a lighter window in the middle
      const inWindow = x > 60 && x < width - 60 && y > 50 && y < height - 50;
      const at = 1 + x * 3;
      row[at] = inWindow ? 0x2c : 0x1f;
      row[at + 1] = inWindow ? 0x33 : 0x24;
      row[at + 2] = inWindow ? 0x42 : 0x30;
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "session-final-capture")));
const port = Number(arg("--port", "5377"));
const mode = arg("--mode", "after");
const skins = [{ id: "pulsatrix", label: "dark" }, { id: "pulsatrix-light", label: "light" }];
const pageName = "session-final-capture";

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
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
  const base = `http://127.0.0.1:${port}/src/gallery/${pageName}.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });
  const desktop = mockDesktopPng();
  await page.route("**/api/**/image", (route) => route.fulfill({ status: 200, contentType: "image/png", body: desktop }));
  for (const { id, label } of skins) {
    await page.goto(`${base}?skin=${id}`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-gallery-session-final] img");
    const row = join(outDir, `${mode}-${label}.png`);
    await page.screenshot({ path: row });
    console.log(row);
    await page.locator("[data-gallery-session-final] button[aria-label^='Preview']").first().click();
    await page.waitForSelector("[role='dialog'] img", { state: "attached" });
    // the viewer fades the image in; let it settle before the shot
    await page.waitForTimeout(600);
    const open = join(outDir, `${mode}-${label}-open.png`);
    await page.screenshot({ path: open });
    console.log(open);
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}