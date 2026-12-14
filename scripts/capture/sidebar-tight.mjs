#!/usr/bin/env node
/**
 * The sidebar's tight list (#7338), the fourth density: one line per bot.
 * Real AppSidebar, Sidebar and ChatView (gallery
 * src/gallery/app-shell-sidebar.html, cast src/gallery/tight-list-scene.ts),
 * synthetic data, headless Chrome only.
 *
 * Shots, light and dark: the whole window at 1280 in the tight list, an
 * organization and a personal account; each state alone, cut to the sidebar
 * (a bot at work, unread and waiting on the person, the pointer on a row with
 * its bubble, the keyboard focus, a long list scrolled with the unread
 * pill); the drawer of a narrow window at 390 and at 400; the account menu's Sidebar view; and the
 * three other densities on the same cast, to compare with main. Next to the
 * PNGs, what the DOM says (capture.json): the density, the height of every
 * row, how many bots show without scrolling, page errors.
 *
 *   node scripts/capture/sidebar-tight.mjs [--out DIR] [--port N] [--lang fr|en] [--only-densities]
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
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "sidebar-tight")));
const port = Number(arg("--port", "5347"));
const lang = arg("--lang", "fr");
const onlyDensities = process.argv.includes("--only-densities");
const chrome = process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// the default skin and its light twin, the two the design was drawn in
const themes = [
  { theme: "dark", skin: "pulsatrix" },
  { theme: "light", skin: "pulsatrix-light" },
];
const WIDE = { width: 1280, height: 720 };
const row = (id) => `aside[data-sidebar] [data-sidebar-bot-row="${id}"][role="button"]`;
/** A cut of the sidebar around some rows: from the first row's top to the last one's bottom, with a margin. */
const cut = (from, to, margin = 34) => ({ from, to, margin });

const states = themes.flatMap(({ theme, skin }) => [
  { name: `tight-1280-${theme}`, skin, ...WIDE, cast: "tight", density: "tight" },
  { name: `tight-1280-${theme}-personal`, skin, ...WIDE, cast: "tight-personal", density: "tight" },
  { name: `tight-working-${theme}`, skin, ...WIDE, cast: "tight", density: "tight", clip: cut("margot", "tisane") },
  { name: `tight-unread-waiting-${theme}`, skin, ...WIDE, cast: "tight", density: "tight", clip: cut("milo", "quartz") },
  { name: `tight-hover-${theme}`, skin, ...WIDE, cast: "tight", density: "tight", hover: "balise", clip: cut("tisane", "capucine") },
  { name: `tight-focus-${theme}`, skin, ...WIDE, cast: "tight", density: "tight", focus: "colibri", clip: cut("tisane", "capucine") },
  { name: `tight-focus-bubble-${theme}`, skin, ...WIDE, cast: "tight", density: "tight", focus: "colibri", rest: true, clip: cut("tisane", "capucine") },
  { name: `tight-long-${theme}`, skin, width: 1280, height: 400, cast: "tight", density: "tight", scroll: 120 },
  { name: `tight-390-${theme}-drawer`, skin, width: 390, height: 640, cast: "tight", density: "tight", openDrawer: true },
  { name: `tight-400-${theme}-drawer`, skin, width: 400, height: 640, cast: "tight", density: "tight", openDrawer: true },
  { name: `tight-account-menu-${theme}`, skin, ...WIDE, cast: "tight", density: "tight", accountMenu: true },
]);
const densities = themes.flatMap(({ theme, skin }) => ["comfortable", "compact", "icons"].flatMap((density) => [
  { name: `${density}-1280-${theme}`, skin, ...WIDE, cast: "tight", density },
  { name: `${density}-390-${theme}-drawer`, skin, width: 390, height: 640, cast: "tight", density, openDrawer: true },
]));
const shots = onlyDensities ? densities : [...states, ...densities];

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

/** What the page says about its sidebar, read in the browser. */
function readSidebar() {
  const aside = document.querySelector("aside[data-sidebar]");
  const list = aside?.querySelector("[data-virtual-root]");
  const box = list?.getBoundingClientRect();
  const rows = [...(aside?.querySelectorAll('[data-sidebar-bot-row][role="button"]') ?? [])];
  const inView = rows.filter((node) => {
    const r = node.getBoundingClientRect();
    return box && r.height > 0 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5;
  });
  const bubble = document.querySelector("[data-sidebar-row-bubble]");
  return {
    viewport: { width: innerWidth, height: innerHeight },
    density: aside?.getAttribute("data-sidebar-density") ?? null,
    asideWidth: aside ? Math.round(aside.getBoundingClientRect().width) : null,
    rowHeights: [...new Set(rows.map((node) => Math.round(node.getBoundingClientRect().height)))],
    avatarWidths: [...new Set(rows.map((node) => Math.round(node.querySelector("[data-sidebar-row-avatar]")?.getBoundingClientRect().width ?? 0)))],
    bots: rows.length,
    botsInView: inView.length,
    pinnedRows: aside?.querySelectorAll("[data-sidebar-pinned-rows] [data-sidebar-bot-row][role=button]").length ?? 0,
    pinnedTiles: aside?.querySelectorAll("[data-sidebar-tile-labels]").length ?? 0,
    trails: [...(aside?.querySelectorAll("[data-sidebar-row-trail]") ?? [])].map((node) => node.getAttribute("data-sidebar-row-trail")),
    unreadDots: aside?.querySelectorAll("[data-sidebar-unread-dot]").length ?? 0,
    // the dots a person sees: in a drawer the three other densities hide them behind the row's menu
    unreadDotsShown: [...(aside?.querySelectorAll("[data-sidebar-unread-dot]") ?? [])].filter((node) => getComputedStyle(node).opacity !== "0").length,
    unreadPill: aside?.querySelector("[data-sidebar-more-unread]")?.textContent ?? null,
    bubble: bubble ? bubble.textContent : null,
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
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
  const base = `http://127.0.0.1:${port}/src/gallery/app-shell-sidebar.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  for (const shot of shots) {
    const context = await browser.newContext({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
    // an organization's window (parity: the foot names the organization) or a personal one
    const account = shot.cast === "tight" ? "&parity=1" : "";
    // a cold gallery bundles its dependencies on the first page, then reloads it
    await page.goto(`${base}?skin=${shot.skin}&lang=${lang}&density=${shot.density}&cast=${shot.cast}${account}`, { waitUntil: "networkidle", timeout: 120_000 });
    await page.waitForSelector("[data-composer-dock] textarea", { timeout: 120_000 });
    if (shot.openDrawer) {
      await page.click("[data-drawer-button]");
      await page.waitForSelector("[data-drawer-scrim]");
    }
    await page.waitForSelector("aside[data-sidebar] [data-sidebar-bot-row]");
    // the pointer starts on the conversation, off every row
    await page.mouse.move(shot.width - 40, 200);
    if (shot.scroll) {
      await page.evaluate((top) => { document.querySelector("aside[data-sidebar] [data-virtual-root]").scrollTop = top; }, shot.scroll);
    }
    if (shot.hover) {
      const box = await page.locator(row(shot.hover)).boundingBox();
      await page.mouse.move(box.x + box.width * 0.72, box.y + box.height / 2, { steps: 4 });
      await page.waitForSelector("[data-sidebar-row-bubble]");
    }
    if (shot.focus) {
      // the keyboard walks to the row: Tab from the row before it
      await page.locator(row(shot.focus)).evaluate((node) => {
        const rows = [...document.querySelectorAll('aside[data-sidebar] [data-sidebar-bot-row][role="button"]')];
        rows[rows.indexOf(node) - 1]?.focus();
      });
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.locator(row(shot.focus)).evaluate((node) => { if (document.activeElement !== node) node.focus(); });
      if (shot.rest) await page.waitForSelector("[data-sidebar-row-bubble]");
    }
    if (shot.accountMenu) {
      await page.click('[data-sidebar-foot] button[aria-haspopup="menu"]');
      await page.click('[role="menu"] [data-menu-key="sidebar-view"]');
      await page.waitForSelector('[data-submenu="sidebar-view"]');
    }
    await page.waitForTimeout(shot.focus && !shot.rest ? 150 : 500);
    const note = { file: `${shot.name}.png`, ...shot, lang, dom: await page.evaluate(readSidebar) };
    let clip;
    if (shot.clip) {
      const first = await page.locator(row(shot.clip.from)).boundingBox();
      const last = await page.locator(row(shot.clip.to)).boundingBox();
      clip = { x: 0, y: Math.max(0, first.y - shot.clip.margin), width: 336, height: last.y + last.height - first.y + shot.clip.margin * 2 };
    }
    await page.screenshot({ path: join(outDir, note.file), fullPage: false, ...(clip ? { clip } : {}) });
    note.errors = errors;
    notes.push(note);
    console.log(note.file, JSON.stringify({ density: note.dom.density, rows: note.dom.rowHeights, avatars: note.dom.avatarWidths, inView: note.dom.botsInView, pinnedRows: note.dom.pinnedRows, tiles: note.dom.pinnedTiles, trails: note.dom.trails, dots: `${note.dom.unreadDotsShown}/${note.dom.unreadDots}`, pill: note.dom.unreadPill, bubble: note.dom.bubble, errors: errors.length }));
    await context.close();
  }
  await writeFile(join(outDir, onlyDensities ? "capture-densities.json" : "capture.json"), JSON.stringify(notes, null, 2) + "\n");
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
