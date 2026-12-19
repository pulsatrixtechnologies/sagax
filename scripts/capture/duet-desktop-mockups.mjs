#!/usr/bin/env node
/**
 * Headless captures of the duet desktop mockups
 * (src/gallery/duet-desktop-mockups.html). The window is never shown.
 * Port 5173 is refused. The server this script starts is stopped by its pid.
 *
 *   node scripts/capture/duet-desktop-mockups.mjs [--out DIR] [--port N] [--only SUBSTRING]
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
const outDir = resolve(arg("--out", join(here, "docs", "mockups", "duet-desktop")));
const port = Number(arg("--port", "5471"));
if (port === 5173) throw new Error("port 5173 is never used");
const only = arg("--only", "");

const themes = [
  { theme: "light", skin: "duet-light" },
  { theme: "dark", skin: "duet-dark" },
];
const widths = [
  { width: 1440, height: 900, size: "1440" },
  { width: 1000, height: 900, size: "1000" },
  { width: 419, height: 900, size: "break" },
];
const shots = [];
for (const theme of themes) {
  shots.push({ proposal: "current", ...theme, width: 1440, height: 900, size: "1440" });
  for (const proposal of ["a", "b", "c"]) {
    for (const size of widths) shots.push({ proposal, ...theme, ...size });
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

function readWindow() {
  const root = document.querySelector("[data-duet-desktop]");
  const tabs = document.querySelector("[data-layout-tabs]");
  const composer = document.querySelector("[data-composer-box]");
  const tabBox = tabs?.getBoundingClientRect();
  const composerBox = composer?.getBoundingClientRect();
  const sidebar = document.querySelector("aside[data-sidebar]");
  const sideBox = sidebar?.getBoundingClientRect();
  const chat = document.querySelector("[data-chat-column]");
  return {
    proposal: root?.getAttribute("data-duet-desktop") ?? null,
    wide: root?.getAttribute("data-duet-wide") ?? null,
    skin: document.documentElement.dataset.skin ?? null,
    sidebarVisible: Boolean(sideBox && sideBox.width > 40 && sideBox.left >= -1 && sideBox.right > 40),
    channels: Boolean(document.querySelector("[data-duet-channel]")),
    bots: Boolean(document.querySelector("[data-duet-bots]")),
    model: Boolean(document.querySelector("[data-duet-model]")),
    rounds: Boolean(document.querySelector("[data-rounds-header]")),
    menu: Boolean(document.querySelector("[data-rounds-menu]")),
    tabsBelowComposer: Boolean(tabBox && composerBox && tabBox.top > composerBox.bottom - 4),
    column: document.querySelector("[data-layout-column]")?.getAttribute("data-layout-column") ?? null,
    chatWidth: Math.round(chat?.getBoundingClientRect().width ?? 0),
    drawer: Boolean(document.querySelector("[data-drawer-every-width]")),
    composer: Boolean(composer),
    modelChip: Boolean(document.querySelector("[data-composer-model-chip]:not([hidden])")),
  };
}

const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
const logVite = (chunk) => {
  const text = String(chunk);
  if (/error|Error|failed|Failed/i.test(text)) process.stderr.write(text);
};
vite.stdout?.on("data", logVite);
vite.stderr?.on("data", logVite);
console.log(`vite pid ${vite.pid} port ${port}`);
let browser;
const notes = [];
try {
  const base = `http://127.0.0.1:${port}/src/gallery/duet-desktop-mockups.html`;
  await waitForServer(base);
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const shot of shots.filter((item) => !only || `${item.proposal}-${item.size}-${item.theme}`.includes(only))) {
    const file = `${shot.proposal}-${shot.size}-${shot.theme}.png`;
    const note = { file, ...shot };
    const context = await browser.newContext({
      viewport: { width: shot.width, height: shot.height },
      deviceScaleFactor: 1,
      locale: "en-CA",
      colorScheme: shot.theme,
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
    page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
    try {
      await page.goto(`${base}?proposal=${shot.proposal}&lang=en&skin=${shot.skin}`, { waitUntil: "load", timeout: 60_000 });
      await page.waitForSelector("[data-duet-desktop-ready]", { timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(700);
      note.dom = await page.evaluate(readWindow);
      await page.screenshot({ path: join(outDir, file), fullPage: false });
    } catch (error) {
      note.failed = String(error?.message ?? error);
      note.body = await page.evaluate(() => document.body?.innerText?.slice(0, 1500) ?? "").catch(() => "");
      await page.screenshot({ path: join(outDir, file), fullPage: false }).catch(() => {});
    }
    note.errors = errors;
    console.log(file, JSON.stringify({ ...note.dom, failed: note.failed, errors, body: note.body }));
    notes.push(note);
    await context.close();
  }
  await writeFile(join(outDir, "capture.json"), JSON.stringify(notes, null, 2) + "\n");
} finally {
  await browser?.close();
  if (vite.pid) {
    try { process.kill(vite.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}
