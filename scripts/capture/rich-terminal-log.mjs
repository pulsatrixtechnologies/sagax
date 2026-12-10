#!/usr/bin/env node
/**
 * Headless screenshots of the command log of a coding agent (lot 4b), light
 * and dark, English and French: running, finished with every row opened, a
 * removed rule, and the empty state (src/gallery/rich-terminal-log.html).
 * Headless Chrome only: no window opens.
 * Usage: node scripts/capture/rich-terminal-log.mjs [--out DIR] [--port N]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "proof", "rich-terminal-log"));
const port = Number(arg("--port") ?? 5193);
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

let browser;
try {
  const gallery = `http://127.0.0.1:${port}/src/gallery`;
  await waitForServer(`${gallery}/rich-terminal-log.html`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 600, height: 900 }, deviceScaleFactor: 2 });
  for (const lang of ["en", "fr"]) for (const { id, label } of skins) {
    for (const state of ["running", "finished", "empty"]) {
      await page.goto(`${gallery}/rich-terminal-log.html?skin=${id}&lang=${lang}&state=${state}`, { waitUntil: "load" });
      await page.waitForSelector("[data-gallery-state]");
      if (state !== "empty") await page.waitForSelector("[data-command-log]");
      await page.waitForTimeout(300);
      const toggles = page.locator("[data-step-row] > button");
      for (let index = (await toggles.count()) - 1; index >= 0; index--) await toggles.nth(index).click().catch(() => {});
      await page.waitForTimeout(200);
      await page.locator("[data-gallery-state]").screenshot({ path: join(outDir, `${state}-${lang}-${label}.png`) });
      if (state === "finished") {
        // a removal: two presses (the pill arms, then confirms), the sample drops the rule
        const pill = page.locator('[data-command-log-rule="1"] [data-confirm-pill]');
        await pill.click(); await pill.click();
        await page.waitForSelector('[data-command-log-rule="1"]', { state: "detached" });
        await page.locator("[data-gallery-state]").screenshot({ path: join(outDir, `rule-removed-${lang}-${label}.png`) });
      }
    }
  }
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  try { process.kill(-vite.pid, "SIGTERM"); } catch { vite.kill("SIGTERM"); }
}
