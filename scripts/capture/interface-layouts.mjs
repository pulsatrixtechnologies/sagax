#!/usr/bin/env node
/**
 * The five interface layouts and their welcomes, headless (lot G of
 * M-20261217-036): the gallery src/gallery/interface-layouts.html draws the
 * app's own components per layout (src/lib/interface-layout.ts) on synthetic
 * data, light (daylight) and dark (pulsatrix), French and English. A layout
 * whose pieces have not landed draws what is there; a shot that fails is
 * noted and the run goes on.
 *
 *   node scripts/capture/interface-layouts.mjs [--out DIR] [--port N] [--only SUBSTRING] [--extra QUERY]
 *
 * SAGAX_CHROMIUM overrides the Chrome binary; the window is never shown.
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
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "interface-layouts")));
const port = Number(arg("--port", "5391"));
if (port === 5173) throw new Error("port 5173 is never used");
const chrome = process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const only = arg("--only", "");
// an extra gallery parameter (e.g. --card approval), passed through to the page
const extra = arg("--extra", "");

const layouts = ["sagax", "claude", "grok", "duet", "dots"];
const themes = [
  { theme: "dark", skin: "pulsatrix" },
  { theme: "light", skin: "daylight" },
];
const shots = themes.flatMap(({ theme, skin }) =>
  ["fr", "en"].flatMap((lang) =>
    layouts.flatMap((layout) =>
      ["chat", "home"].map((screen) => ({ name: `${screen}-${layout}-${theme}-${lang}`, layout, screen, skin, theme, lang })),
    ),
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

/** What the page says about the window it drew, read in the browser. */
function readWindow() {
  const row = document.querySelector("[data-interface-layouts-gallery]");
  const bubble = Boolean(document.querySelector("[data-chat-bubble], [data-retro-role]"));
  const log = document.querySelector("[role='log']");
  // the layout's welcome: Claude's greeting, Dots' first screen, or the empty
  // conversation of the others. A message, even one with no text, is a bubble.
  const welcome = Boolean(
    document.querySelector("[data-greeting-home], [data-dots-meet]")
    || (!bubble && log?.querySelector(".justify-center")),
  );
  const box = document.querySelector("[data-composer-box]");
  const card = document.querySelector("[data-page-card]");
  return {
    gallery: row?.getAttribute("data-interface-layouts-gallery") ?? null,
    welcome,
    bubble,
    places: Boolean(document.querySelector("[data-places-titlebar]")),
    title: document.querySelector("[data-chat-breadcrumb]")?.textContent?.replace(/\s+/g, " ").trim() || null,
    inlineBox: Boolean(box?.hasAttribute("data-composer-inline")),
    modelUnder: Boolean(document.querySelector("[data-composer-under-model]")),
    note: Boolean(document.querySelector("[data-composer-note]")),
    pageCard: card ? (card.getAttribute("data-page-card-look") || "preview") : null,
    pagePane: document.querySelector("[data-page-panel]")?.getAttribute("data-page-surface-mode") ?? null,
    profile: document.body.innerText.includes("Example User"),
    left: document.querySelector("[data-layout-left]")?.getAttribute("data-layout-left") ?? null,
    skin: document.documentElement.dataset.skin ?? null,
    rounds: Boolean(document.querySelector("[data-layout-frame]")),
    centered: Boolean(document.querySelector('[data-layout-column="centered"]')),
    sidebar: Boolean(document.querySelector("aside[data-sidebar]")),
    composer: Boolean(document.querySelector("[data-composer-dock] textarea")),
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
    guidLike: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.test(document.body.innerText),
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
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: shot.lang === "fr" ? "fr-CA" : "en-CA", colorScheme: shot.theme });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
      await page.goto(`${base}?layout=${shot.layout}&screen=${shot.screen}&lang=${shot.lang}&skin=${shot.skin}${extra ? `&${extra}` : ""}`, { waitUntil: "networkidle" });
      await page.waitForSelector("[data-interface-layouts-ready]", { timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(600);
      note.dom = await page.evaluate(readWindow);
      await page.screenshot({ path: join(outDir, note.file), fullPage: false });
      note.errors = errors;
      console.log(note.file, JSON.stringify({ ...note.dom, errors }));
      await context.close();
    } catch (error) {
      // a layout whose pieces are missing on this branch is noted, not fatal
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
