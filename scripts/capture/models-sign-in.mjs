#!/usr/bin/env node
/**
 * M-20261129-085: headless screenshots of the models window (Manage models)
 * on an organization server whose own sign-ins are missing, through the real
 * ModelPicker (src/gallery/settings-pages.html?picker=1): the person's three
 * Claude accounts and their ChatGPT one connected (no "Sign-in required"),
 * and none connected (the note is there). Light and dark. Real Chrome
 * headless (channel "chrome"), DPR 2, no window; the gallery answers /api itself.
 * Usage: node scripts/capture/models-sign-in.mjs [--out DIR] [--port N] [--mode before|after]
 * Files: <mode>-<theme>-<connected|none>.png
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "models-sign-in")));
const port = Number(arg("--port", "5361"));
const mode = arg("--mode", "after");
const skins = [{ id: "pulsatrix-light", label: "light" }, { id: "pulsatrix", label: "dark" }];
const scenes = [{ id: "claude-server-out", label: "connected" }, { id: "claude-server-out-none", label: "none" }];

async function waitForServer(url, ms = 180_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/settings-pages.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const skin of skins) {
    for (const scene of scenes) {
      const page = await browser.newPage({ viewport: { width: 1100, height: 820 }, deviceScaleFactor: 2, colorScheme: skin.label });
      page.on("pageerror", (error) => console.error("page error:", error.stack));
      await page.goto(`${base}?picker=1&org=1&accounts=${scene.id}&skin=${skin.id}&lang=en`, { waitUntil: "networkidle", timeout: 240_000 });
      await page.waitForSelector('[role="dialog"]', { timeout: 60_000 });
      await page.waitForTimeout(1200);
      const file = join(outDir, `${mode}-${skin.label}-${scene.label}.png`);
      await page.screenshot({ path: file });
      console.log(file, JSON.stringify(await page.locator('[role="dialog"]').first().innerText()).slice(0, 400));
      await page.close();
    }
  }
} catch (error) {
  console.error(error);
  console.error(log);
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
