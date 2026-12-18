#!/usr/bin/env node
/**
 * Headless screenshots of the Memory records a reply used (#8324): the chips
 * under their reply, a chip focused, the record panel a click opens, and the
 * view of a person the records do not belong to.
 * Chromium, channel chrome, no window. Never port 5173.
 * Usage: node scripts/capture/reply-memory-refs.mjs [--out DIR] [--port N] [--mode before|after]
 * Files: <mode>-<state>-<lang>-<skin>-<width>.png
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", process.env.SAGAX_CAPTURE_OUT ?? join(tmpdir(), "sagax-captures", "reply-memory-refs")));
const port = Number(arg("--port", "5383"));
const mode = arg("--mode", "after");
const skins = [{ id: "pulsatrix-light", label: "light" }, { id: "pulsatrix", label: "dark" }];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error("gallery did not start");
}

const viteBin = join(root, "node_modules", "vite", "bin", "vite.js");
const vite = spawn(process.execPath, [viteBin, "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
  detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/reply-memory-refs.html`;
  await waitForServer(base);
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const shots = [
    ...["en", "fr"].flatMap((lang) => skins.flatMap((skin) => ["chips", "focus", "open"].map((state) => ({ lang, skin, state, width: 1440 })))),
    ...[700, 390].flatMap((width) => ["chips", "open"].map((state) => ({ lang: "en", skin: skins[0], state, width }))),
    { lang: "en", skin: skins[0], state: "other", width: 1440 },
  ];
  for (const shot of shots) {
    const page = await browser.newPage({ viewport: { width: shot.width, height: 900 }, deviceScaleFactor: 1 });
    const query = new URLSearchParams({ skin: shot.skin.id, lang: shot.lang, ...(shot.state === "other" ? { viewer: "other" } : {}) });
    await page.goto(`${base}?${query}`, { waitUntil: "load" });
    await page.waitForSelector('[data-gallery-ready="1"]', { timeout: 20_000 });
    const chip = page.locator("[data-record-id]").first();
    await chip.waitFor({ timeout: 20_000 });
    if (shot.state === "focus") {
      await page.keyboard.press("Tab");
      await chip.focus();
    }
    if (shot.state === "open") {
      await chip.click();
      // before #8324 the click opened nothing: the same screen is the proof
      await page.waitForSelector("[data-memory-record-panel]", { timeout: 3_000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
    await page.screenshot({ path: join(outDir, `${mode}-${shot.state}-${shot.lang}-${shot.skin.label}-${shot.width}.png`) });
    await page.close();
  }
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (log) console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (vite.pid) {
    try { process.kill(-vite.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}
