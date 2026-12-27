#!/usr/bin/env node
/**
 * Captures of what a turn that something from outside started asks the person (D-20261226-003), drawn by the real chat
 * (src/gallery/interface-layouts.html?card=reach...): the four layouts, English and French, light and dark, 390 and 1440
 * wide. Headless Chrome only, on its own Vite port.
 *   node scripts/capture/outside-turns.mjs [--out DIR] [--port N] [--only SUBSTRING]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "outside-turns")));
const port = Number(arg("--port", "5469"));
const only = arg("--only", "");

const SKINS = { sagax: ["daylight", "pulsatrix"], claude: ["claude-light", "claude-dark"], grok: ["reference-light", "reference-dark"], dots: ["dots-light", "dots-dark"] };
const every = Object.entries(SKINS).flatMap(([layout, skins]) => skins.flatMap((skin, dark) => ["en", "fr"].flatMap((lang) => [390, 1440].map((width) => ({ layout, skin, lang, width, theme: dark ? "dark" : "light" })))));
const shots = [
  // the message to a colleague everywhere, the call and the file in the ordinary layout
  ...every.map((shot) => ({ ...shot, card: "reach" })),
  ...["reach-call", "reach-file"].flatMap((card) => every.filter(({ layout }) => layout === "sagax").map((shot) => ({ ...shot, card }))),
].map((shot) => ({ ...shot, file: `${shot.card}-${shot.layout}-${shot.theme}-${shot.lang}-${shot.width}` }));

const vite = spawn(process.execPath, [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } });
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/interface-layouts.html`;
  for (const start = Date.now(); ; await new Promise((done) => setTimeout(done, 400))) {
    if (vite.exitCode !== null) throw new Error(`port ${port} is taken`);
    try { if ((await fetch(base)).status < 500) break; } catch { /* retry */ }
    if (Date.now() - start > 120_000) throw new Error("gallery did not start");
  }
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const shot of shots.filter((each) => each.file.includes(only))) {
    const context = await browser.newContext({ viewport: { width: shot.width, height: 820 }, hasTouch: shot.width < 600, isMobile: shot.width < 600, locale: shot.lang === "fr" ? "fr-CA" : "en-CA", timezoneId: "America/Toronto" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
    await page.clock.setFixedTime(new Date("2026-11-26T15:00:00Z"));
    await page.goto(`${base}?layout=${shot.layout}&screen=chat&lang=${shot.lang}&page=closed&skin=${shot.skin}&card=${shot.card}`, { waitUntil: "commit" });
    await page.waitForSelector("[data-interface-layouts-ready]", { timeout: 180_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: join(outDir, `${shot.file}.png`) });
    console.log(shot.file, errors.join(" | "));
    await context.close();
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
