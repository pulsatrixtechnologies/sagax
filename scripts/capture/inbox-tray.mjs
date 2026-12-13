#!/usr/bin/env node
/**
 * Headless screenshots of the Inbox tray in the real shell
 * (src/gallery/app-shell-sidebar.html?tray=…, fixtures in
 * src/gallery/inbox-tray-scene.ts), dark and light, in each of its states:
 * three waiting, one, none, one answered, an answer in words, closed (the
 * bell and its count), a notice open, an approval's details, the History,
 * the Journal, the Filters menu, the keys, several ticked, the Ignored view,
 * a keyboard open, and three waiting in English. Exits 1 on a page error. Synthetic data only.
 * Headless Chrome: no window opens. The gallery server it starts is stopped
 * by its own process id.
 * Usage: node scripts/capture/inbox-tray.mjs --out DIR [--port N]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outArg = arg("--out");
if (!outArg) throw new Error("--out DIR is required (captures never land in the repository)");
const outDir = resolve(outArg);
const port = Number(arg("--port") ?? 5194);
const skins = [{ id: "pulsatrix", label: "dark" }, { id: "pulsatrix-light", label: "light" }];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

const answer = (page) => page.locator("[data-inbox-open] [data-ask-choice]").first().click();
const inWords = async (page) => {
  await page.locator("[data-inbox-open] [data-ask-choice]").last().click();
  await page.locator("[data-inbox-open] textarea").fill("Sample answer in words");
};
const STATES = [
  { name: "three", tray: "three" },
  { name: "one", tray: "one" },
  { name: "none", tray: "none" },
  { name: "answered", tray: "three", act: answer },
  { name: "other", tray: "three", act: inWords },
  { name: "closed", tray: "closed" },
  { name: "notice", tray: "three", act: (page) => page.locator("[data-inbox-notice-row]").click() },
  { name: "approval", tray: "one", act: (page) => page.locator("[data-inbox-approval] button[aria-expanded]").first().click() },
  { name: "history", tray: "history" },
  { name: "journal", tray: "journal" },
  { name: "filters", tray: "three", act: (page) => page.locator("[data-inbox-filters]").click() },
  { name: "keys", tray: "three", act: async (page) => { await page.locator("[data-inbox-options]").click(); await page.locator("[data-inbox-keys]").click(); } },
  { name: "select", tray: "three", act: async (page) => { await page.locator("[data-inbox-options]").click(); await page.locator("[data-inbox-select]").click(); await page.locator("[data-inbox-tick]").first().click(); } },
  { name: "ignored", tray: "ignored" },
  // opened from the keyboard: focus is on the tray, the open request wears the ring
  { name: "keyboard", tray: "closed", act: (page) => page.locator("[data-sidebar-inbox-bell]").press("Enter") },
];

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/app-shell-sidebar.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const errors = [];
  const shoot = async (state, skin, lang) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 803 }, deviceScaleFactor: 1.5 });
    page.on("pageerror", (error) => errors.push(`${state.name}: ${error.message}`));
    await page.goto(`${base}?${new URLSearchParams({ tray: state.tray, skin: skin.id, lang, select: "nova" })}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-sidebar-inbox-bell]", { timeout: 60_000 });
    if (state.tray !== "closed") await page.waitForSelector("[data-inbox-tray]", { timeout: 30_000 });
    await page.waitForTimeout(900);
    await state.act?.(page);
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(outDir, `tray-${state.name}-${skin.label}${lang === "fr" ? "" : `-${lang}`}.png`) });
    await page.close();
  };
  for (const skin of skins) {
    for (const state of STATES) await shoot(state, skin, "fr");
    await shoot(STATES[0], skin, "en");
  }
  if (errors.length) throw new Error(errors.join("\n"));
  console.log(`screenshots in ${outDir}, no page error`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (log) console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (vite.pid) process.kill(vite.pid, "SIGTERM");
}
