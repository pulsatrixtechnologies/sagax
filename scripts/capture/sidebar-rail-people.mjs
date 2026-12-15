#!/usr/bin/env node
/**
 * The icons rail with people in it (#7939): the rail's thin divider sits
 * above every row that carries the drag mark (styles.css), so the capture
 * shows the separator on bots and, after the fix, on people too.
 * Real Sidebar (gallery src/gallery/sidebar.html, ?rail=1&sharing=1: an
 * organization with two people beside the bots), synthetic data, headless
 * Chrome only. Next to the PNGs, capture.json says what the DOM holds: each
 * rail row's kind, its drag mark and whether the divider rule paints above
 * it (the ::before's computed content).
 *
 *   node scripts/capture/sidebar-rail-people.mjs [--out DIR] [--port N]
 *
 * SAGAX_CHROMIUM overrides the Chrome binary.
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "sidebar-rail-people"));
const port = Number(arg("--port") ?? 5361);
const skins = [{ id: "pulsatrix", label: "dark" }, { id: "daylight", label: "light" }];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

/** Each rail row: its kind, its drag mark and the divider rule's answer. */
const readRail = () => {
  const rail = document.querySelector("[data-sidebar-rail]");
  if (!rail) return null;
  return [...rail.querySelectorAll("[data-sidebar-item-drag]")].map((el) => {
    const row = el.querySelector("[data-sidebar-bot-row], [data-sidebar-group-row]");
    const id = row?.getAttribute("data-sidebar-bot-row") ?? row?.getAttribute("data-sidebar-group-row");
    return { id, mark: el.getAttribute("data-sidebar-item-drag"), divider: getComputedStyle(el, "::before").content };
  });
};

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

const notes = [];
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/sidebar.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, executablePath: process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  for (const { id, label } of skins) {
    const context = await browser.newContext({ viewport: { width: 400, height: 1015 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.goto(`${base}?skin=${id}&lang=fr&rail=1&sharing=1`, { waitUntil: "load" });
    await page.waitForSelector('[data-sidebar-group-row]');
    await page.waitForTimeout(500);
    const name = `rail-people-${label}`;
    await page.locator("[data-gallery]").screenshot({ path: join(outDir, `${name}.png`) });
    notes.push({ file: `${name}.png`, skin: id, rows: await page.evaluate(readRail) });
    console.log(name, JSON.stringify(notes.at(-1).rows));
    await context.close();
  }
  await writeFile(join(outDir, "capture.json"), JSON.stringify(notes, null, 2) + "\n");
} finally {
  await browser?.close();
  try { process.kill(-vite.pid, "SIGTERM"); } catch { vite.kill("SIGTERM"); }
}