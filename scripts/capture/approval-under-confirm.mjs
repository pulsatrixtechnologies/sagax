#!/usr/bin/env node
/**
 * Headless proof for #8497 (src/gallery/approval-under-confirm.html): the
 * approval card behind the preset confirm dialog, in every interface preset
 * the themes cover, light and dark, with the dialog closed and open. System
 * Chrome, headless: no window opens.
 * The PNGs live on the shared proofs branch (pr-assets/shared, folder
 * docs/screenshots/approval-under-confirm-8549/before|after), not on the
 * product branch; --out points the run there.
 * Usage:
 *   node scripts/capture/approval-under-confirm.mjs [--out DIR] [--port N] [--tag before|after]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chrome> to point at the system browser)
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
const outDir = resolve(arg("--out", join(root, "docs/screenshots/approval-under-confirm", arg("--tag", "after"))));
const port = Number(arg("--port", "5489"));
if (port === 5173) throw new Error("port 5173 is never used");
const shots = [
  { preset: "grok", skin: "pulsatrix-light", label: "grok-light" },
  { preset: "grok", skin: "pulsatrix", label: "grok-dark" },
  { preset: "sagax", skin: "pulsatrix-light", label: "default-light" },
  { preset: "sagax", skin: "pulsatrix", label: "default-dark" },
  { preset: "claude", skin: "pulsatrix-light", label: "claude-light" },
  { preset: "claude", skin: "pulsatrix", label: "claude-dark" },
  { preset: "duet", skin: "pulsatrix-light", label: "duet-light" },
  { preset: "duet", skin: "pulsatrix", label: "duet-dark" },
  { preset: "dots", skin: "pulsatrix-light", label: "dots-light" },
  { preset: "dots", skin: "pulsatrix", label: "dots-dark" },
];

async function waitForServer(url, ms = 120_000) {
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
  const base = `http://127.0.0.1:${port}/src/gallery/approval-under-confirm.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const chrome = process.env.SAGAX_VERIFY_BROWSER_CHROME;
  browser = await chromium.launch(chrome ? { headless: true, executablePath: chrome } : { channel: "chrome", headless: true });
  for (const shot of shots) {
    const page = await browser.newPage({ viewport: { width: shot.preset === "duet" ? 390 : 1440, height: 900 }, colorScheme: shot.skin === "pulsatrix" ? "dark" : "light" });
    page.on("pageerror", (error) => console.error("page error:", error.stack));
    await page.route("**/api/**", (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not in this gallery" }) }));
    await page.goto(`${base}?preset=${shot.preset}&skin=${shot.skin}&lang=fr`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-inline-approval] [data-always-allow]", { timeout: 60_000 });
    await page.waitForSelector("[data-skin-family]", { timeout: 60_000 });
    await page.screenshot({ path: join(outDir, `${shot.label}-closed.png`), animations: "disabled" });
    await page.locator(`[data-skin-family=${shot.preset === "sagax" ? "pulsatrix" : shot.preset === "grok" ? "reference" : shot.preset}]`).click();
    await page.waitForSelector("[role=alertdialog]", { timeout: 60_000 });
    await page.screenshot({ path: join(outDir, `${shot.label}-dialog.png`), animations: "disabled" });
    console.log(shot.label, "closed + dialog");
    await page.close();
  }
} catch (error) {
  console.error(error);
  console.error(log);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (vite.pid) {
    try { process.kill(vite.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}