#!/usr/bin/env node
/**
 * Before/after captures for #10229 (the Claude layout's four defects): the
 * long bot name in the header's crumb, the name opening the bot panel, the
 * home greeting on a phone, and the left column's loading state. The gallery
 * src/gallery/interface-layouts.html draws the app's own components on
 * synthetic data; its #10229 parameters (botname, person, fresh) set the
 * state each defect needs. Headless Chrome only; the window is never shown.
 *
 *   node scripts/capture/claude-layout-10229.mjs --out DIR [--port N] [--only SUBSTRING]
 *
 * SAGAX_CHROMIUM overrides the Chrome binary.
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
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "claude-layout-10229")));
const port = Number(arg("--port", "5393"));
if (port === 5173) throw new Error("port 5173 is never used");
const chrome = process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const only = arg("--only", "");

// A name long enough to reach the header's controls at 390 px, and a first
// name long enough to overflow the greeting on a phone. Both invented.
const LONG_BOT = "Atlas Coordination of the Weekly Delivery Schedule";
const LONG_PERSON = "Bartholomew";

const skins = [
  { skin: "daylight", theme: "light" },
  { skin: "pulsatrix", theme: "dark" },
];
const widths = [390, 768, 1440];
const shots = [];
for (const { skin, theme } of skins) {
  for (const width of widths) {
    shots.push({ name: `d1-name-${width}-${theme}`, query: `layout=claude&screen=chat&page=closed&lang=en&skin=${skin}&botname=${encodeURIComponent(LONG_BOT)}`, width });
  }
}
// The short name at 390: it must show whole beside the controls (the crumb
// sits in the flow, so the controls take their own space; the reserve
// subtracted from an in-flow title cut a short name with room left).
for (const { skin } of skins) {
  shots.push({ name: `d1s-short-${skin}`, query: `layout=claude&screen=chat&page=closed&lang=en&skin=${skin}`, width: 390 });
}
for (const { skin, theme, width } of [
  { skin: "daylight", theme: "light", width: 1440 },
  { skin: "pulsatrix", theme: "dark", width: 390 },
]) {
  shots.push({
    name: `d2-panel-${width}-${theme}`, width,
    query: `layout=claude&screen=chat&page=closed&lang=en&skin=${skin}&botname=${encodeURIComponent(LONG_BOT)}`,
    click: "[data-crumb-name]",
  });
}
for (const { skin, theme } of skins) {
  shots.push({ name: `d3-greeting-390-${theme}`, query: `layout=claude&screen=home&lang=en&skin=${skin}&person=${LONG_PERSON}`, width: 390 });
}
shots.push(
  { name: "d3-greeting-768-light", query: `layout=claude&screen=home&lang=en&skin=daylight&person=${LONG_PERSON}`, width: 768 },
  { name: "d3-greeting-1440-light", query: `layout=claude&screen=home&lang=en&skin=daylight&person=${LONG_PERSON}`, width: 1440 },
);
for (const { skin, theme } of skins) {
  for (const width of [390, 1440]) {
    shots.push({ name: `d4-loading-${width}-${theme}`, query: `layout=claude&screen=chat&page=closed&lang=en&skin=${skin}&fresh=1`, width });
  }
}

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

/** What the page says about the four defects, read in the browser. */
function readWindow() {
  const name = document.querySelector("[data-crumb-name]");
  const bar = document.querySelector("[data-chat-header-bar]");
  const controls = document.querySelector("[data-chathead-controls]");
  const greeting = document.querySelector("[data-greeting-line]");
  const loading = document.querySelector("[data-places-loading]");
  const recent = document.querySelector("[data-recent-threads]");
  // Does the crumb's name box end before the right controls? (Defect 1.)
  const nameRight = name?.getBoundingClientRect().right ?? null;
  const controlsLeft = controls?.getBoundingClientRect().left ?? null;
  return {
    nameTag: name?.tagName ?? null,
    nameAriaExpanded: name?.getAttribute("aria-expanded") ?? null,
    nameClipped: name ? name.scrollWidth > name.clientWidth + 1 : null,
    nameBeforeControls: nameRight !== null && controlsLeft !== null ? nameRight <= controlsLeft + 1 : null,
    crumbReserve: bar?.style.getPropertyValue("--header-controls-reserve") || null,
    centerMaxWidth: document.querySelector("[data-chat-header-center]")?.style.maxWidth || null,
    greetingClipped: greeting ? greeting.scrollWidth > greeting.clientWidth + 1 : null,
    greetingLines: greeting ? Math.round(greeting.getBoundingClientRect().height / parseFloat(getComputedStyle(greeting).lineHeight || "1")) : null,
    loading: loading?.textContent ?? null,
    recentText: recent?.textContent?.replace(/\s+/g, " ").trim().slice(0, 80) ?? null,
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
  };
}

const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
const notes = [];
try {
  const base = `http://127.0.0.1:${port}/src/gallery/interface-layouts.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  for (const shot of shots.filter((s) => !only || s.name.includes(only))) {
    const note = { file: `${shot.name}.png`, ...shot };
    try {
      const context = await browser.newContext({ viewport: { width: shot.width, height: 900 }, deviceScaleFactor: 2, locale: "en-CA", colorScheme: shot.query.includes("pulsatrix") ? "dark" : "light" });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
      await page.goto(`${base}?${shot.query}`, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-interface-layouts-ready]", { timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(600);
      if (shot.click) {
        await page.click(shot.click);
        await page.waitForTimeout(400);
      }
      note.dom = await page.evaluate(readWindow);
      await page.screenshot({ path: join(outDir, note.file), fullPage: false });
      note.errors = errors;
      console.log(note.file, JSON.stringify({ ...note.dom, errors }));
      await context.close();
    } catch (error) {
      note.failed = String(error?.message ?? error);
      console.log(note.file, "FAILED", note.failed);
    }
    notes.push(note);
  }
  await writeFile(join(outDir, "capture.json"), JSON.stringify(notes, null, 2) + "\n");
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}