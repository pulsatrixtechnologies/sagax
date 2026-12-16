#!/usr/bin/env node
/**
 * Headless screenshots of the lookup line under the connect form's address
 * field (mockup A, D-20261215-025): the real card of
 * src/gallery/server-lookup-line.tsx in each state of the typed address's
 * lookup, in the dark and the light skin. A stubbed desktop answers, no
 * server anywhere and no window opens.
 * Usage: node scripts/capture/server-lookup-line.mjs [--out DIR] [--port N] [--lang fr]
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
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "server-lookup-line")));
const port = Number(arg("--port", "5317"));
const lang = arg("--lang", "fr");

const skins = [
  { id: "pulsatrix", label: "dark" },
  { id: "daylight", label: "light" },
];

/** Each state of the line with the address typed for it. "searching" never
 * answers (the gallery's stub holds), the others answer at once. */
const states = [
  { name: "searching", address: "sagax.example.com" },
  { name: "found", address: "sagax.example.com" },
  { name: "notFound", address: "sagax.example.com" },
  { name: "invalid", address: "http://bots.example.com" },
];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { const res = await fetch(url); if (res.status < 500) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Vite gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let viteLog = "";
vite.stdout?.on("data", (c) => { viteLog += c; });
vite.stderr?.on("data", (c) => { viteLog += c; });

const file = (name, label) => join(outDir, `${name}-${label}.png`);

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/server-lookup-line.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CHROMIUM ? { executablePath: process.env.SAGAX_CHROMIUM } : { channel: "chrome" }) });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 }, deviceScaleFactor: 2 });
  page.on("pageerror", (error) => console.error("page error:", error.stack));
  for (const { id, label } of skins) {
    for (const { name, address } of states) {
      await page.goto(`${base}?state=${name}&skin=${id}&lang=${lang}`, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-gallery-lookup-line]", { timeout: 30_000 });
      await page.fill('input[placeholder="https://bots.yourcompany.com"]', address);
      // past the 350 ms debounce, then the line (never for "searching": the
      // stub holds, so wait for the wheel itself)
      await page.waitForSelector("form p[aria-live]", { timeout: 30_000 });
      await page.waitForTimeout(400);
      await page.locator('[data-settings-card="organization.connect"]').screenshot({ path: file(name, label) });
      console.log("shot", file(name, label));
    }
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
  if (viteLog.trim() && process.env.SAGAX_VERBOSE) console.error(viteLog);
}