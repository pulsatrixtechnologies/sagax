#!/usr/bin/env node
/**
 * Headless captures of the top area mockups
 * (src/gallery/top-area-mockups.html). The window is never shown.
 * Port 5173 is refused. The server this script starts is stopped by its pid.
 *
 *   node scripts/capture/top-area-mockups.mjs [--out DIR] [--port N] [--only SUBSTRING]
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
const outDir = resolve(arg("--out", join(here, "docs", "mockups", "top-area")));
const port = Number(arg("--port", "5896"));
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 5173) throw new Error("port 5173 is never used");
const only = arg("--only", "");

const shots = [];
for (const [layout, family] of Object.entries({ sagax: "pulsatrix", grok: "reference", claude: "claude", dots: "dots" })) {
  for (const theme of ["light", "dark"]) {
    const skin = layout === "sagax" && theme === "dark" ? family : `${family}-${theme}`;
    for (const panel of ["open", "closed"]) {
      for (const proposal of ["current", "a", "b", "c"]) {
        shots.push({ screen: layout, panel, proposal, theme, skin, width: 1440, height: 900, size: "1440" });
      }
    }
  }
}

// Keep dependency optimization private when node_modules is shared by worktrees.
const server = `
  import { createServer } from "vite";
  const vite = await createServer({
    configFile: "vite.gallery.config.ts",
    cacheDir: "dist-gallery/.vite-top-gallery-${port}",
    optimizeDeps: { entries: ["src/gallery/top-area-mockups.html"] },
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
  const base = `http://127.0.0.1:${port}/src/gallery/top-area-mockups.html`;
  await ready;
  const { chromium } = await import("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: "en-CA",
  });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.clear());
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  for (const shot of shots.filter((item) => !only || `${item.screen}-${item.proposal}-${item.panel}-${item.size}-${item.theme}`.includes(only))) {
    const file = `${shot.screen}-${shot.proposal}-${shot.panel}-${shot.size}-${shot.theme}.png`;
    const note = { file, ...shot };
    await page.emulateMedia({ colorScheme: shot.theme });
    try {
      await page.goto(`${base}?panel=${shot.panel}&layout=${shot.screen}&skin=${shot.skin}#${shot.proposal}`, { waitUntil: "load", timeout: 60_000 });
      await page.waitForSelector(`[data-study="${shot.proposal}"]`);
      await page.waitForSelector("html[data-top-area-ready]", { state: "attached", timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(450);
      await page.evaluate(() => window.dispatchEvent(new Event("resize")));
      if (!await page.locator(".study-grip").count()) throw new Error("No drag areas");
      const panels = await page.locator("[data-panel-bot], [data-panel-card]").count();
      if (panels !== Number(shot.panel === "open")) throw new Error("Unexpected panel state");
      note.dom = await page.evaluate(() => ({
        skin: document.documentElement.dataset.skin,
        overflow: document.body.scrollHeight > innerHeight || document.body.scrollWidth > innerWidth,
        ready: document.querySelector("[data-top-area-ready]")?.getAttribute("data-top-area-ready"),
      }));
      if (note.dom.skin !== shot.skin || note.dom.overflow || note.dom.ready !== shot.screen) {
        throw new Error("Unexpected gallery state");
      }
      await page.screenshot({ path: join(outDir, file), fullPage: false });
    } catch (error) {
      note.failed = String(error?.message ?? error);
    }
    note.errors = errors.splice(0);
    console.log(file, JSON.stringify({ ...note.dom, failed: note.failed, errors: note.errors }));
    notes.push(note);

    if (note.failed) break;
  }
  if (!notes.length || notes.some(note => note.failed || note.errors.length)) process.exitCode = 1;
} finally {
  await browser?.close().catch(() => { process.exitCode = 1; });
  if (vite.pid && vite.exitCode === null && !vite.signalCode) {
    try { process.kill(vite.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}
