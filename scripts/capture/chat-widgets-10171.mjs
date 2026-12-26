#!/usr/bin/env node
/**
 * Captures of the chat widgets of #10171 and #10172, drawn by the real chat
 * (src/gallery/interface-layouts.html?widgets=<case>, chat-widget-cases.ts):
 * light and dark, 390 and 1440 wide, on a touch screen. The clock is held in
 * November 2026. Headless Chrome only.
 *   node scripts/capture/chat-widgets-10171.mjs --tag before|after [--out DIR] [--port N] [--only SUBSTRING]
 *   --base URL uses a gallery that already runs instead of starting one.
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
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "chat-widgets-10171-10172")));
const port = Number(arg("--port", "5463"));
const only = arg("--only", "");
const tag = arg("--tag", "after");

const themes = [{ skin: "daylight", theme: "light" }, { skin: "pulsatrix", theme: "dark" }];
const cases = ["lists", "states", "frames", "product", "form", "crash", "wide"];
const sandboxed = new Set(["form", "crash", "wide"]);
const shots = [
  ...cases.flatMap((name) => themes.map(({ skin, theme }) => ({ name, skin, theme }))),
  // the three light themes whose card outline was clipped
  ...["reference-light", "claude-light", "dots-light"].map((skin) => ({ name: "outline", skin, theme: skin })),
].flatMap((shot) => [390, 1440].map((width) => ({ ...shot, width, file: `${shot.name}-${shot.theme}-${width}` })));

const running = arg("--base", "");
const vite = running ? null : spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
try {
  const base = `${running || `http://127.0.0.1:${port}`}/src/gallery/interface-layouts.html`;
  if (vite) await new Promise((done) => setTimeout(done, 2500));
  for (const start = Date.now(); ; await new Promise((done) => setTimeout(done, 400))) {
    // another gallery may hold the port: never capture its code
    if (vite && vite.exitCode !== null) throw new Error(`port ${port} is taken`);
    try { if ((await fetch(base)).status < 500) break; } catch { /* retry */ }
    if (Date.now() - start > 120_000) throw new Error("gallery did not start");
  }
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const shot of shots.filter((each) => each.file.includes(only))) {
    const context = await browser.newContext({ viewport: { width: shot.width, height: shot.height ?? 1300 }, // Chrome draws a sandboxed frame at half its size in a capture at 2x
      deviceScaleFactor: sandboxed.has(shot.name) ? 1 : 2, hasTouch: true, isMobile: shot.width < 600, locale: "fr-CA", timezoneId: "America/Toronto" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
    await page.clock.setFixedTime(new Date("2026-11-26T15:00:00Z"));
    await page.goto(`${base}?layout=sagax&screen=chat&lang=fr&page=closed&skin=${shot.skin}&widgets=${shot.name}`, { waitUntil: "commit" });
    await page.waitForSelector("[data-interface-layouts-ready]", { timeout: 180_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500);
    const first = page.locator("[data-widget], [data-widget-frame]").first();
    await first.waitFor({ timeout: 60_000 });
    const last = page.locator("[data-widget], [data-widget-frame], [data-ask-card=settled]").last();
    if (sandboxed.has(shot.name)) {
      // the whole window, at the widget's height
      const box = await last.boundingBox();
      await page.setViewportSize({ width: shot.width, height: Math.round(box.height + 420) });
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(outDir, `${shot.file}-${tag}.png`) });
      console.log(shot.file, errors.join(" | "));
      await context.close();
      continue;
    }
    const [a, b] = [await first.boundingBox(), await last.boundingBox()];
    const x = shot.width < 600 ? 0 : Math.max(0, a.x - 40);
    const y = Math.max(0, a.y - 60);
    await page.screenshot({
      path: join(outDir, `${shot.file}-${tag}.png`),
      clip: { x, y, width: Math.min(shot.width - x, 1100), height: Math.min((shot.height ?? 1300) - y, b.y + b.height - y + 60) },
    });
    console.log(shot.file, errors.join(" | "));
    await context.close();
  }
} finally {
  await browser?.close();
  vite?.kill("SIGTERM");
}
