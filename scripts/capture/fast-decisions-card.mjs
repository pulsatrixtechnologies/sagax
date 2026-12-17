#!/usr/bin/env node
/**
 * Headless screenshots of the Settings > Fast decisions card (#8178): the
 * card beside the neighbouring card, Details open, light and dark.
 * (src/gallery/fast-decisions-card.html). Headless Chromium only: no
 * window opens. Usage: node scripts/capture/fast-decisions-card.mjs --out DIR [--tag before|after] [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "fast-decisions-card"));
const tag = arg("--tag") ?? "after";
const port = Number(arg("--port") ?? 5399);
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];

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
  const base = `http://127.0.0.1:${port}/src/gallery/fast-decisions-card.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}) });
  for (const { id, label } of skins) {
    const page = await browser.newPage({ viewport: { width: 760, height: 1100 }, deviceScaleFactor: 2 });
    await page.addInitScript(() => { try { localStorage.setItem("sagax.interfaceMode.v1", "advanced"); } catch { /* none */ } });
    await page.route("**/api/**", async (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not in this gallery" }) }));
    await page.goto(`${base}?skin=${id}&lang=${arg("--lang") ?? "en"}`, { waitUntil: "load" });
    page.on("pageerror", (error) => { console.error(`page: ${error.message}`); });
    await page.waitForSelector('[data-testid="decider-master"]', { timeout: 30_000 });
    // Details folds itself closed with a configured key: open it as a person would.
    await page.locator('[data-settings-card="engines.decisionModel.details"] button').first().click();
    await page.waitForSelector('[data-settings-card="engines.decisionModel.details"][data-open="true"]', { timeout: 30_000 });
    await page.waitForTimeout(300);
    await page.locator("[data-gallery-fast-decisions-card]").screenshot({ path: join(outDir, `fast-decisions-${tag}-${label}.png`) });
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