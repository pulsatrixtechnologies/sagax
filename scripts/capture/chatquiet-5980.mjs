#!/usr/bin/env node
/**
 * Headless captures for #5980 (extra-usage refusal + server-environment wait):
 * before/after × dark/light. Playwright channel chrome, no visible window.
 * Usage: node scripts/capture/chatquiet-5980.mjs [--out DIR] [--port N]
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
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "chatquiet-5980")));
const port = Number(arg("--port", "5398"));
const skins = [
  { id: "pulsatrix", label: "dark" },
  { id: "pulsatrix-light", label: "light" },
];
const modes = ["before", "after"];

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
  const base = `http://127.0.0.1:${port}/src/gallery/chatquiet-5980.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 2 });
  for (const mode of modes) {
    for (const { id, label } of skins) {
      await page.goto(`${base}?skin=${id}&lang=en&mode=${mode}`, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-gallery]");
      const file = join(outDir, `${mode}-${label}.png`);
      await page.locator("[data-gallery]").screenshot({ path: file });
      console.log(file);
    }
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
