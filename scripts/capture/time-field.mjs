#!/usr/bin/env node
/**
 * Headless shots of the time field (gallery) and the routine schedule editor.
 * Chrome, headless, never a visible window. Not port 5173.
 *
 *   node scripts/capture/time-field.mjs --out DIR --prefix before|after
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const arg = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "time-field"));
const prefix = arg("--prefix") ?? "after";
const port = Number(arg("--port") ?? 5488);
const withGallery = process.argv.includes("--gallery") && existsSync(join(root, "src/gallery/time-field.html"));

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });
let browser;
const stop = () => {
  if (!vite.pid) return;
  try { process.kill(vite.pid, "SIGTERM"); } catch { /* already gone */ }
};

try {
  const probe = `http://127.0.0.1:${port}/src/gallery/routine-schedule-editor.html`;
  for (const start = Date.now(); ; await new Promise((done) => setTimeout(done, 400))) {
    try { if ((await fetch(probe)).status < 500) break; } catch { /* retry */ }
    if (Date.now() - start > 90_000) throw new Error(`gallery did not start\n${log.slice(-2000)}`);
  }
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });

  for (const lang of ["en", "fr"]) for (const skin of skins) {
    await page.goto(`${probe}?skin=${skin.id}&lang=${lang}&cron=${encodeURIComponent("30 9 * * 1-5")}`, { waitUntil: "load" });
    // An existing routine opens read-only, and its schedule stays folded until Edit, then the When row.
    await page.waitForSelector("[data-routine-when-sentence]", { timeout: 30_000 });
    const edit = page.locator("[data-routine-edit-mode]");
    if (await edit.count()) {
      await edit.click();
      await page.waitForSelector("button[data-routine-when-row]", { timeout: 10_000 });
    }
    const toggle = page.locator("button[data-routine-when-row]");
    if ((await toggle.count()) && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await page.waitForSelector("[data-schedule-time]", { timeout: 10_000 });
    const field = page.locator("[data-schedule-time]").first();
    await field.scrollIntoViewIfNeeded();
    const box = await field.boundingBox();
    const clip = box ? { x: Math.max(0, box.x - 16), y: Math.max(0, box.y - 72), width: 480, height: 260 } : undefined;
    const file = join(outDir, `${prefix}-schedule-${lang}-${skin.label}.png`);
    await page.screenshot({ path: file, clip });
    console.log(file, await field.evaluate((node) => node.getAttribute("type") || node.getAttribute("role")));
  }

  const timePage = `http://127.0.0.1:${port}/src/gallery/time-field.html`;
  if (withGallery) {
    for (const lang of ["en", "fr"]) for (const skin of skins) {
      await page.goto(`${timePage}?skin=${skin.id}&lang=${lang}`, { waitUntil: "load" });
      await page.waitForSelector("[data-time-gallery]");
      const file = join(outDir, `${prefix}-field-${lang}-${skin.label}.png`);
      await page.screenshot({ path: file });
      console.log(file);
    }
    await page.goto(`${timePage}?skin=pulsatrix&lang=fr`, { waitUntil: "load" });
    const input = page.locator("[data-time-gallery] [data-time-field] input").first();
    await input.click();
    await input.fill("9h37");
    await page.waitForSelector("[role=listbox] [data-mark=typed]");
    await page.screenshot({ path: join(outDir, `${prefix}-list-fr-dark.png`) });
    await page.goto(`${timePage}?skin=daylight&lang=en&motion=reduce`, { waitUntil: "load" });
    const english = page.locator("[data-time-gallery] [data-time-field] input").first();
    await english.click();
    await english.fill("930");
    await page.waitForSelector("[role=listbox]");
    await page.screenshot({ path: join(outDir, `${prefix}-list-en-light.png`) });
    await page.locator("[data-time-end] input").fill("8:00 AM");
    await page.locator("[data-time-end] input").blur();
    await page.waitForSelector("[data-time-order]");
    await page.screenshot({ path: join(outDir, `${prefix}-order-en-light.png`) });
    console.log("list and order shots");
  } else {
    console.log("time field gallery not on this tree yet");
  }
  await page.close();
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  stop();
}
