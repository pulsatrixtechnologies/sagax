#!/usr/bin/env node
// Headless captures of waiting cards that ask the same thing
// [D-20261212-104], in the Inbox tray and in the pinned card, dark and
// light, closed and open: one bot asked the same question three times
// (one group, none closed), then a move and its reverse (two questions,
// side by side). Each theme shows the same states. Synthetic names only.
// Headless Chrome: no window opens. The gallery server it starts is
// stopped by its own process id. Exits 1 on a page error.
// Usage: node scripts/capture/waiting-card-groups.mjs [--out DIR] [--port N] [--lang fr|en]
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "waiting-card-groups"));
const port = Number(arg("--port") ?? 5471);
const lang = arg("--lang") ?? "fr";
if (port === 5173) throw new Error("refusing the app dev port");
const skins = [{ id: "pulsatrix", label: "dark" }, { id: "pulsatrix-light", label: "light" }];
const pages = [
  { name: "tray", path: "/src/gallery/approvals-page.html", query: { tray: "groups" }, ready: "[data-inbox-tray]", shot: "[data-inbox-tray]", viewport: { width: 760, height: 860 } },
  { name: "pinned", path: "/src/gallery/waiting-card-groups.html", query: {}, ready: "[data-pinned-waiting]", shot: "[data-shot]", viewport: { width: 760, height: 620 } },
];

async function waitForServer(url, ms = 180_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error("gallery did not start");
}

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
});
const vitePid = vite.pid;
let browser;
let failed = false;
try {
  const base = `http://127.0.0.1:${port}`;
  await waitForServer(`${base}${pages[0].path}`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  for (const view of pages) {
    for (const skin of skins) {
      for (const state of ["closed", "open"]) {
        const page = await browser.newPage({ viewport: view.viewport, deviceScaleFactor: 1.5 });
        page.on("pageerror", (error) => { failed = true; console.log(`ERROR: ${String(error?.stack ?? error).slice(0, 600)}`); });
        await page.goto(`${base}${view.path}?${new URLSearchParams({ ...view.query, skin: skin.id, lang })}`, { waitUntil: "load" });
        await page.waitForSelector(view.ready, { timeout: 60_000 });
        await page.waitForSelector("[data-waiting-group-toggle]", { timeout: 30_000 });
        if (state === "open") {
          await page.locator("[data-waiting-group-toggle]").first().click();
          await page.waitForSelector("[data-waiting-folded]");
        }
        // what the capture shows, in words: the same line must print for the dark and the light theme
        const seen = await page.evaluate(() => ({
          groups: document.querySelectorAll("[data-waiting-group-toggle]").length,
          under: document.querySelectorAll("[data-waiting-folded]").length,
          line: document.querySelector("[data-waiting-group-toggle]")?.textContent?.trim() ?? "",
          expanded: document.querySelector("[data-waiting-group-toggle]")?.getAttribute("aria-expanded") ?? "",
        }));
        await page.mouse.move(0, 0);
        await page.waitForTimeout(350);
        await page.locator(view.shot).first().screenshot({ path: join(outDir, `${lang}-${skin.label}-${view.name}-${state}.png`) });
        console.log(`${lang} ${view.name} ${state} ${skin.label}: ${JSON.stringify(seen)}`);
        await page.close();
      }
    }
  }
} catch (error) {
  failed = true;
  console.log(String(error?.stack ?? error));
} finally {
  await browser?.close();
  if (vitePid) {
    try { process.kill(vitePid, "SIGTERM"); } catch { /* gone */ }
  }
}
process.exit(failed ? 1 : 0);
