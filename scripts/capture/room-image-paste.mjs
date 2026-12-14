#!/usr/bin/env node
/**
 * Headless captures of the room composer after a pasted image (issue #7048,
 * src/gallery/room-image-paste): a colleague in a room with a bot, the image
 * either attached or refused with its reason, dark and light. Headless Chrome
 * only: no window opens.
 * Usage: node scripts/capture/room-image-paste.mjs [--out DIR] [--port N] [--prefix before|after]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "room-image-paste"));
const port = Number(arg("--port") ?? 5196);
const prefix = arg("--prefix") ?? "after";
const skins = [{ id: "pulsatrix", label: "dark" }, { id: "pulsatrix-light", label: "light" }];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

try {
  const base = `http://127.0.0.1:${port}/src/gallery/room-image-paste.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}) });
  for (const { id, label } of skins) for (const scenario of ["attached", "refused"]) {
    const page = await browser.newPage({ viewport: { width: 1000, height: 420 }, deviceScaleFactor: 2, colorScheme: label });
    page.on("pageerror", (error) => console.error(`page error: ${error.message}`));
    page.on("console", (message) => { if (message.type() === "error") console.error(`console: ${message.text()}`); });
    await page.goto(`${base}?skin=${id}&lang=fr&case=${scenario}`, { waitUntil: "load" });
    await page.waitForSelector("[data-gallery-room-paste]");
    // the page pastes by itself; wait for the chip or the reason line
    await page.waitForFunction(() => Boolean(document.querySelector('[aria-label="Preview sketch.png"], [data-composer-error], [role="status"], [role="alert"]')), null, { timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(600);
    await page.locator("[data-gallery-room-paste]").screenshot({ path: join(outDir, `${prefix}-${scenario}-${label}.png`) });
    await page.close();
  }
  await browser.close();
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  try { process.kill(-vite.pid, "SIGTERM"); } catch { vite.kill("SIGTERM"); }
}