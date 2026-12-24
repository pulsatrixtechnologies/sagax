#!/usr/bin/env node
/**
 * Before/after captures for #10175 part 4: on a touch screen the code and
 * table tools of a chat block stay in their row instead of waiting for a
 * mouse hover that a touch screen never sends. The gallery
 * src/gallery/interface-layouts.html draws the app's own components; its
 * blocks parameter (?blocks=1) puts a short code block and a table in the
 * conversation. Touch context at phone width (390) and wide (1440), every
 * layout. Headless Chrome only; the window is never shown.
 *
 *   node scripts/capture/block-tools-touch-10175.mjs --out DIR [--port N] [--only SUBSTRING]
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
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "block-tools-touch-10175")));
const port = Number(arg("--port", "5395"));
if (port === 5173) throw new Error("port 5173 is never used");
const chrome = process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const only = arg("--only", "");

const layouts = ["sagax", "claude", "grok", "dots"];
const skins = [
  { skin: "daylight", theme: "light" },
  { skin: "pulsatrix", theme: "dark" },
];
const shots = [
  { tag: "touch390", width: 390, height: 760 },
  { tag: "touch1440", width: 1440, height: 900 },
].flatMap(({ tag, width, height }) =>
  layouts.flatMap((layout) =>
    skins.map(({ skin, theme }) => ({
      name: `${tag}-${layout}-${theme}`,
      width,
      height,
      query: `layout=${layout}&screen=chat&lang=fr&skin=${skin}&blocks=1`,
    })),
  ),
);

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

/** Whether the code and table tools of each revealed block are reachable
 * without a hover (#10175), read in the browser. */
function readWindow() {
  const blocks = [...document.querySelectorAll("[data-reveal-tools]")];
  const rows = blocks.map((block) => {
    const bar = block.querySelector(":scope > [data-block-tools]");
    if (!bar) return null;
    const first = bar.querySelector("[data-block-part]") ?? bar.querySelector("[data-ui-movable]");
    return {
      kind: block.getAttribute("data-reveal-tools"),
      toolsOpacity: first ? getComputedStyle(first).opacity : null,
      toolsPointer: first ? getComputedStyle(first).pointerEvents : null,
      inRow: Math.abs(bar.getBoundingClientRect().height) > 0,
    };
  }).filter(Boolean);
  return {
    revealed: blocks.length,
    rows,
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
      const context = await browser.newContext({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: "fr-CA", colorScheme: shot.query.includes("pulsatrix") ? "dark" : "light" });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
      await page.goto(`${base}?${shot.query}`, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-interface-layouts-ready]", { timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(600);
      // bring the block into view: scroll the last bot bubble to the middle
      await page.evaluate(() => {
        const blocks = [...document.querySelectorAll("[data-reveal-tools]")];
        blocks[blocks.length - 1]?.scrollIntoView({ block: "center" });
      });
      await page.waitForTimeout(400);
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