#!/usr/bin/env node
/** Headless captures for the quiet desktop gallery. No window. Not port 5173. */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const outDir = resolve(arg("--out") ?? join(root, "captures", "add-lot-06"));
const port = Number(arg("--port") ?? 5374);
if (port === 5173) throw new Error("port 5173 is reserved");
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
const views = ["login", "desk", "reload", "engines", "filter"];
const shots = ["before", "after"];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error("gallery did not start");
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root,
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, NODE_ENV: "development" },
});
const vitePid = vite.pid;
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/quiet-desktop.html`;
  await waitForServer(base);
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 960, height: 720 }, deviceScaleFactor: 2 });
  for (const shot of shots) {
    for (const lang of ["fr", "en"]) {
      for (const { id, label } of skins) {
        for (const view of views) {
          await page.goto(`${base}?view=${view}&shot=${shot}&skin=${id}&lang=${lang}`, { waitUntil: "load" });
          await page.waitForSelector("[data-gallery-ready='1']", { timeout: 20_000 });
          await page.waitForSelector(`[data-quiet-view='${view}']`);
          await page.screenshot({ path: join(outDir, `quiet-${view}-${shot}-${lang}-${label}.png`) });
        }
      }
    }
  }
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (log) console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (vitePid) {
    try { process.kill(vitePid, "SIGTERM"); } catch { /* already gone */ }
  }
}
