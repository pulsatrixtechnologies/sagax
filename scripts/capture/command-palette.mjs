#!/usr/bin/env node
// Headless before/after captures for Sagax issue #5986 (command palette).
// Gallery Vite on an allowed port; headless Chrome only (channel: chrome).
// usage: node scripts/capture/command-palette.mjs --root <worktree> --mode before|after --out DIR [--port 5199]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const root = arg("root", process.cwd());
const mode = arg("mode", "after");
const out = arg("out", join(root, "artifacts/captures/palette-5986"));
const port = Number(arg("port", "5199"));
assert(mode === "after" || mode === "before", "--mode is after or before");
assert(port >= 5176 && port <= 5206, "Use an allowed Vite port (5176 to 5206).");

const vite = spawn(
  process.execPath,
  [join(root, "node_modules/vite/bin/vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
);
let viteLog = "";
vite.stdout.on("data", (chunk) => { viteLog += chunk; });
vite.stderr.on("data", (chunk) => { viteLog += chunk; });
const exited = new Promise((done) => vite.once("exit", done));

let browser;
try {
  for (let attempt = 0; ; attempt++) {
    if (vite.exitCode !== null) throw new Error(`Vite exited: ${viteLog}`);
    try {
      if ((await fetch(`http://127.0.0.1:${port}/src/gallery/command-palette.html`)).ok) break;
    } catch { /* still starting */ }
    if (attempt >= 120) throw new Error(`Vite did not start: ${viteLog}`);
    await new Promise((ready) => setTimeout(ready, 500));
  }
  await mkdir(out, { recursive: true });
  const { chromium } = await import(`${join(root, "node_modules/playwright/index.mjs")}`);
  browser = await chromium.launch({
    headless: true,
    channel: "chrome",
    ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}),
  });

  for (const scheme of ["dark", "light"]) {
    const context = await browser.newContext({
      viewport: { width: 900, height: 720 },
      deviceScaleFactor: 2,
      colorScheme: scheme,
    });
    const page = await context.newPage();
    const skin = scheme === "dark" ? "pulsatrix" : "pulsatrix-light";
    await page.goto(`http://127.0.0.1:${port}/src/gallery/command-palette.html?lang=en&skin=${skin}`, { waitUntil: "networkidle" });
    await page.waitForSelector('[role="dialog"]', { timeout: 20_000 });
    await page.waitForTimeout(400);
    const path = join(out, `${mode}-en-${scheme}.png`);
    await page.locator('[role="dialog"]').screenshot({ path, animations: "disabled" });
    await context.close();
  }
  console.log(`OK ${mode} → ${out}`);
} finally {
  await browser?.close().catch(() => {});
  vite.kill("SIGTERM");
  await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
  if (vite.exitCode === null && vite.signalCode === null) vite.kill("SIGKILL");
}
