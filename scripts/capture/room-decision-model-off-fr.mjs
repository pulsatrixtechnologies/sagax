#!/usr/bin/env node
/**
 * Before and after captures of the Auto-room notice that stays English on a
 * French interface (#10435): the line over the conversation of a room whose
 * decision model is off, with its link. One surface, the real component,
 * synthetic data: src/gallery/group-route-refusal.html with &case=answered,
 * a room whose default responder is Auto and whose config has no decision
 * model, so the room draws the notice (room.responder.jevOffHint +
 * room.responder.jevOffOpen). French only, light skin, 390 and 1440 px.
 * Headless Chromium only: no window opens.
 * Usage: node scripts/capture/room-decision-model-off-fr.mjs --out DIR --tag before|after [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "room-decision-model-fr-10435"));
const tag = arg("--tag") ?? "after";
const port = Number(arg("--port") ?? 5487);
if (port === 5173) throw new Error("port 5173 is never used");
const width = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

async function waitForServer(url, ms = 120_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ } await new Promise((done) => setTimeout(done, 500)); }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

const gallery = "group-route-refusal";
const query = "case=answered";
let browser;

try {
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME || process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const base = `http://127.0.0.1:${port}/src/gallery/${gallery}.html`;
  await waitForServer(base);
  for (const { width: w, height } of width) {
    const page = await browser.newPage({ viewport: { width: w, height }, deviceScaleFactor: 2, locale: "fr-CA" });
    await page.addInitScript(() => { try { localStorage.setItem("sagax.interfaceMode.v1", "advanced"); } catch { /* none */ } });
    await page.goto(`${base}?${query}&lang=fr&skin=daylight`, { waitUntil: "load" });
    await page.waitForSelector("[data-shot='room']");
    // the store hydrates a beat after the room mounts: wait for the notice itself
    await page.waitForSelector("[data-testid='room-jev-off']");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(outDir, `decision-off-${w}-${tag}.png`) });
    await page.close();
    console.log(`decision-off-${w}-${tag}.png`);
  }
  await browser.close();
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch { /* already gone */ }
  try { process.kill(-vite.pid); } catch { /* already gone */ }
  process.exit(process.exitCode);
}