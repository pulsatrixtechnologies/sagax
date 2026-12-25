#!/usr/bin/env node
/**
 * Before and after captures for the untitled thread label and the recall
 * crossing chip (#10231). Two surfaces, the real components, synthetic data:
 * - shell: src/gallery/app-shell-sidebar.html with &untitled=1, the thread
 *   list in the sidebar under the sentinel title and the header's pill;
 * - room: src/gallery/group-route-refusal.html with &case=answered&recall=1,
 *   the room's crossing chip over the answer under it.
 * Light and dark, French and English, at 390 and 1440 px. Headless Chromium
 * only: no window opens. Usage: node scripts/capture/untitled-recall-labels.mjs --out DIR --tag before|after [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "untitled-thread-fr"));
const tag = arg("--tag") ?? "after";
const port = Number(arg("--port") ?? 5297);
if (port === 5173) throw new Error("port 5173 is never used");
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
const widths = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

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

const pages = [
  { surface: "shell", gallery: "app-shell-sidebar", query: "untitled=1", ready: "[data-app-shell]" },
  { surface: "room", gallery: "group-route-refusal", query: "case=answered&recall=1", ready: "[data-shot='room']" },
];

try {
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME || process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  for (const { surface, gallery, query, ready } of pages) {
    const base = `http://127.0.0.1:${port}/src/gallery/${gallery}.html`;
    await waitForServer(base);
    for (const { width, height } of widths) {
      for (const { id, label } of skins) {
        for (const lang of ["fr", "en"]) {
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, locale: lang === "fr" ? "fr-CA" : "en-CA" });
          await page.addInitScript(() => { try { localStorage.setItem("sagax.interfaceMode.v1", "advanced"); } catch { /* none */ } });
          await page.goto(`${base}?${query}&lang=${lang}&skin=${id}`, { waitUntil: "load" });
          await page.waitForSelector(ready);
          // the store hydrates a beat after the shell mounts: wait for drawn text
          await page.waitForFunction(() => document.body.innerText.trim().length > 50, undefined, { timeout: 30_000 });
          // phone width: the sidebar lives in the drawer, open it headlessly
          if (surface === "shell" && width < 640) {
            await page.click("[data-drawer-button]");
            await page.waitForSelector("[data-drawer-scrim]");
          }
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(600);
          await page.screenshot({ path: join(outDir, `${tag}-${width}-${surface}-${label}-${lang}.png`) });
          await page.close();
          console.log(`${tag}-${width}-${surface}-${label}-${lang}.png`);
        }
      }
    }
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