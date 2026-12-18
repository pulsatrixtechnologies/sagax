#!/usr/bin/env node
/**
 * Headless screenshots of Projects (M-20261216-012, #8195), gallery
 * src/gallery/projects.html: the switch off (today's sidebar, unchanged),
 * then on: the sidebar's Projects section with each project's place line,
 * the Projects page, New project, a project's page with its Instructions
 * and Files cards, the instructions opened in place, and a project's
 * conversation with "Nimbus ›" in its header. Light and dark, French then
 * English. Headless Chrome only: no window opens.
 * Usage: node scripts/capture/projects-place-and-pages.mjs [--out DIR] [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "verification", "assets", "projects-place-and-pages"));
const port = Number(arg("--port") ?? 5463);
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
const shots = [
  { name: "before-sidebar-off", query: "view=chat&projects=off", ready: "[data-sidebar]", target: "[data-sidebar]" },
  { name: "sidebar", query: "view=chat", ready: "[data-sidebar-projects]", target: "[data-sidebar]" },
  { name: "projects-page", query: "view=projects", ready: "[data-project-card]" },
  { name: "new-project", query: "view=projects&dialog=new", ready: '[data-project-dialog="new"] [data-project-place-option]' },
  { name: "project-page", query: "view=project", ready: "[data-project-files] [data-project-file]" },
  { name: "project-instructions", query: "view=project", ready: "[data-project-instructions-preview]", click: "[data-project-instructions-edit]", after: "[data-project-instructions-editor]" },
  { name: "project-conversation", query: "view=conversation", ready: "[data-project-crumb]" },
];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
  detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/projects.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(120_000);
  page.on("pageerror", (error) => { console.error("pageerror", error.message); });
  for (const { id, label } of skins) {
    for (const lang of ["fr", "en"]) {
      for (const shot of shots) {
        await page.goto(`${base}?skin=${id}&lang=${lang}&${shot.query}`, { waitUntil: "load" });
        await page.waitForSelector(shot.ready);
        if (shot.click) {
          await page.click(shot.click);
          await page.waitForSelector(shot.after);
        }
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        const name = `${shot.name}-${label}-${lang}.png`;
        if (shot.target) await page.locator(shot.target).first().screenshot({ path: join(outDir, name) });
        else await page.screenshot({ path: join(outDir, name) });
        console.log(name);
      }
    }
  }
} finally {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid); } catch { /* already gone */ }
  if (log.trim()) console.error(log.slice(-2000));
}
