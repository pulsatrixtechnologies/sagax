#!/usr/bin/env node
/**
 * Headless captures of the thread reply mockups
 * (src/gallery/thread-replies-mockups.html). The window is never shown.
 * Port 5173 is refused. The server this script starts is stopped by its pid.
 *
 *   node scripts/capture/thread-replies-mockups.mjs [--out DIR] [--port N] [--only SUBSTRING]
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "docs", "mockups", "thread-replies")));
const port = Number(arg("--port", "54983"));
if (port === 5173) throw new Error("port 5173 is never used");
const only = arg("--only", "");

const themes = [
  { theme: "light", skin: "reference-light" },
  { theme: "dark", skin: "reference-dark" },
];
const shots = themes.flatMap(({ theme, skin }) =>
  ["current", "a", "b", "c"].map(proposal => ({ theme, skin, proposal, width: 1440, height: 900, size: "1440" })),
);

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
const logVite = (chunk) => {
  const text = String(chunk);
  if (/error|Error|failed|Failed/i.test(text)) process.stderr.write(text);
};
vite.stdout?.on("data", logVite);
vite.stderr?.on("data", logVite);
console.log(`vite pid ${vite.pid} port ${port}`);
let browser;
const notes = [];
try {
  const base = `http://127.0.0.1:${port}/src/gallery/thread-replies-mockups.html`;
  await waitForServer(base);
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const shot of shots.filter((item) => !only || `${item.proposal}-${item.size}-${item.theme}`.includes(only))) {
    const file = `${shot.proposal}-${shot.size}-${shot.theme}.png`;
    const note = { file, ...shot };
    const context = await browser.newContext({
      viewport: { width: shot.width, height: shot.height },
      deviceScaleFactor: 1,
      locale: "en-CA",
      colorScheme: shot.theme,
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
    page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
    try {
      await page.goto(`${base}?proposal=${shot.proposal}&lang=en&skin=${shot.skin}`, { waitUntil: "load", timeout: 60_000 });
      await page.waitForSelector("[data-thread-replies-ready]", { timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(700);
      const body = await page.locator("body").innerText();
      if (!body.includes("Exclude returns") || body.includes("Check inventory") !== (shot.proposal === "current")
        || await page.locator("html").getAttribute("data-skin") !== shot.skin) throw new Error("Unexpected transcript or skin");
      await page.screenshot({ path: join(outDir, file), fullPage: false });
    } catch (error) {
      note.failed = String(error?.message ?? error);
      note.body = await page.evaluate(() => document.body?.innerText?.slice(0, 1500) ?? "").catch(() => "");
      await page.screenshot({ path: join(outDir, file), fullPage: false }).catch(() => {});
    }
    note.errors = errors;
    console.log(file, JSON.stringify({ failed: note.failed, errors, body: note.body }));
    notes.push(note);
    await context.close();
  }
  if (notes.some(note => note.failed || note.errors.length)) process.exitCode = 1;
  await writeFile(join(outDir, "capture.json"), JSON.stringify(notes, null, 2) + "\n");
} finally {
  await browser?.close().catch(() => {});
  if (vite.pid && vite.exitCode === null && !vite.signalCode) {
    try { process.kill(vite.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}
