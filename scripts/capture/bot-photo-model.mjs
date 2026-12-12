#!/usr/bin/env node
/**
 * Headless screenshots of Bot > Model with its "Photo model" row: the bot's
 * own model, a chosen model with the line a conversation shows, the chosen
 * model while its computer is closed, no provider that reads images, and the
 * model menu open on the row (src/gallery/bot-photo-model.html). No window
 * opens. Usage: node scripts/capture/bot-photo-model.mjs --out DIR [--tag after] [--port N] [--lang fr]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser, or --channel chrome)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "bot-photo-model"));
const tag = arg("--tag") ?? "after";
const port = Number(arg("--port") ?? 5327);
const lang = arg("--lang") ?? "fr";
const channel = arg("--channel");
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
  const base = `http://127.0.0.1:${port}/src/gallery/bot-photo-model.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    ...(channel ? { channel } : {}),
    ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}),
  });
  const page = await browser.newPage({ viewport: { width: 900, height: 820 }, deviceScaleFactor: 2 });
  await page.addInitScript(() => { try { localStorage.setItem("sagax.interfaceMode.v1", "advanced"); } catch { /* none */ } });
  await page.route("**/api/**", (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not in this gallery" }) }));
  for (const view of ["same", "chosen", "unavailable", "none"]) {
    for (const { id, label } of skins) {
      await page.goto(`${base}?skin=${id}&lang=${lang}&case=${view}`, { waitUntil: "load" });
      await page.waitForSelector("[data-bot-photo-model]");
      await page.waitForTimeout(300);
      await page.locator('[data-gallery-panel=""]').screenshot({ path: join(outDir, `photo-model-${view}-${lang}-${tag}-${label}.png`) });
    }
  }
  // the bot's own model menu, opened from the row: the engines that take pictures
  for (const { id, label } of skins) {
    await page.goto(`${base}?skin=${id}&lang=${lang}&case=same&room=1`, { waitUntil: "load" });
    await page.waitForSelector("[data-bot-photo-model]");
    await page.locator("[data-bot-photo-model] button").first().click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(outDir, `photo-model-menu-${lang}-${tag}-${label}.png`) });
    // every model of those engines, a model of the person's computer included
    await page.getByText(/^(Tous les modèles|All models)$/).first().click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(outDir, `photo-model-menu-all-${lang}-${tag}-${label}.png`) });
    // the models of the person's computer: a hand pick the photo model accepts
    await page.locator("button:has(svg.lucide-monitor)").last().click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(outDir, `photo-model-menu-computer-${lang}-${tag}-${label}.png`) });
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
