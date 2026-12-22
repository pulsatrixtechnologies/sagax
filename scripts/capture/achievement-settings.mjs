#!/usr/bin/env node
/**
 * Headless screenshots of the earned notification over an open Settings window
 * (#10013): the banner against the window's controls at 1440 and at 390 px,
 * dark and light. Headless Chrome only: no window opens. Logs where the banner
 * sits against the Settings window so a before/after pair is self-evident.
 * Usage: node scripts/capture/achievement-settings.mjs [--out DIR] [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "achievement-settings"));
const port = Number(arg("--port") ?? 5297);

const SKINS = [{ id: "pulsatrix", label: "dark" }, { id: "daylight", label: "light" }];
const SIZES = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];
const NOTES = [];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

/** The banner's box, the Settings window's box, once the banner has landed. */
async function boxes(page) {
  await page.waitForSelector("[data-achievement-toast]", { timeout: 10_000 });
  await page.waitForSelector("[data-settings-window]", { timeout: 10_000 });
  await page.waitForTimeout(900); // past the pop-in, well inside the stay
  return page.evaluate(() => {
    const toast = document.querySelector("[data-achievement-toast]");
    const window = document.querySelector("[data-settings-window]");
    const banner = toast?.getBoundingClientRect();
    const win = window?.getBoundingClientRect();
    return banner && win
      ? { banner: { top: banner.top, bottom: banner.bottom }, window: { top: win.top, bottom: win.bottom }, viewport: innerHeight }
      : null;
  });
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
  detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

try {
  const base = `http://127.0.0.1:${port}/src/gallery/achievement-earned.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });

  for (const skin of SKINS) {
    for (const { width, height } of SIZES) {
      for (let attempt = 0; ; attempt += 1) {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
        try {
          await page.goto(`${base}?back=settings&achievement=first-words&skin=${skin.id}&lang=en`, { waitUntil: "load" });
          const geometry = await boxes(page);
          if (!geometry) throw new Error("no banner");
          const clear = geometry.banner.bottom <= geometry.window.top;
          NOTES.push(`${width}/${skin.label}: banner ${Math.round(geometry.banner.top)}..${Math.round(geometry.banner.bottom)}, window top ${Math.round(geometry.window.top)} -> ${clear ? "above the window" : "over the window"}`);
          await page.screenshot({ path: join(outDir, `settings-${width}-${skin.label}.png`) });
          break;
        } catch (error) {
          if (attempt >= 1) { NOTES.push(`${width}/${skin.label}: ${String(error).split("\n")[0]}`); break; }
          await page.waitForTimeout(1500);
        } finally {
          await page.close().catch(() => {});
        }
      }
    }
  }

  await browser.close();
  console.log(`screenshots in ${outDir}`);
  for (const note of NOTES) console.log(`- ${note}`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  try { process.kill(-vite.pid, "SIGTERM"); } catch { vite.kill("SIGTERM"); }
}