#!/usr/bin/env node
/**
 * Headless captures of the sidebar and desktop mockups
 * (src/gallery/claude-desktop-mockups.html). The window is never shown.
 * Port 5173 is refused. The server this script starts is stopped by its pid.
 *
 *   node scripts/capture/claude-desktop-mockups.mjs [--out DIR] [--port N] [--only SUBSTRING]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "docs", "mockups", "claude-desktop")));
const port = Number(arg("--port", "5867"));
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 5173) throw new Error("port 5173 is never used");
const only = arg("--only", "");

const themes = [
  { theme: "light", skin: "claude-light" },
  { theme: "dark", skin: "claude-dark" },
];
const shots = [];
for (const theme of themes) {
  for (const screen of ["sidebar", "entry", "write", "settings"]) {
    for (const proposal of ["current", "a", "b", "c"]) {
      shots.push({ screen, proposal, ...theme, width: 1440, height: 900, size: "1440" });
    }
  }
}

// Keep dependency optimization private when node_modules is shared by worktrees.
const server = `
  import { createServer } from "vite";
  const vite = await createServer({
    configFile: "vite.gallery.config.ts",
    cacheDir: "dist-gallery/.vite-claude-gallery-${port}",
    optimizeDeps: { entries: ["src/gallery/claude-desktop-mockups.html"] },
    server: { host: "127.0.0.1", port: ${port}, strictPort: true },
  });
  await vite.listen();
  process.send("ready");
`;
const vite = spawn(process.execPath, ["--input-type=module", "-e", server], {
  cwd: here, stdio: ["ignore", "inherit", "inherit", "ipc"],
});
const ready = new Promise((resolveReady, reject) => {
  vite.once("message", resolveReady);
  vite.once("error", reject);
  vite.once("exit", () => reject(new Error("Gallery exited before startup")));
});
console.log(`vite pid ${vite.pid} port ${port}`);
let browser;
const notes = [];
try {
  const base = `http://127.0.0.1:${port}/src/gallery/claude-desktop-mockups.html`;
  await ready;
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const shot of shots.filter((item) => !only || `${item.screen}-${item.proposal}-${item.size}-${item.theme}`.includes(only))) {
    const file = `${shot.screen}-${shot.proposal}-${shot.size}-${shot.theme}.png`;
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
      await page.goto(`${base}?screen=${shot.screen}&proposal=${shot.proposal}&lang=en&skin=${shot.skin}`, { waitUntil: "load", timeout: 60_000 });
      await page.waitForSelector("[data-claude-desktop-ready]", { timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(700);
      note.dom = await page.evaluate(() => ({
        skin: document.documentElement.dataset.skin,
        overflow: document.body.scrollHeight > innerHeight || document.body.scrollWidth > innerWidth,
        ready: document.querySelector("[data-claude-desktop-ready]")?.getAttribute("data-claude-desktop-ready"),
      }));
      if (note.dom.skin !== shot.skin || note.dom.overflow || note.dom.ready !== shot.screen) {
        throw new Error("Unexpected gallery state");
      }
      await page.screenshot({ path: join(outDir, file), fullPage: false });
    } catch (error) {
      note.failed = String(error?.message ?? error);
    }
    note.errors = errors;
    console.log(file, JSON.stringify({ ...note.dom, failed: note.failed, errors }));
    notes.push(note);
    await context.close();
    if (note.failed) break;
  }
  if (!notes.length || notes.some(note => note.failed || note.errors.length)) process.exitCode = 1;
} finally {
  await browser?.close().catch(() => { process.exitCode = 1; });
  if (vite.pid && vite.exitCode === null && !vite.signalCode) {
    try { process.kill(vite.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}
