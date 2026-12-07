#!/usr/bin/env node
// Headless captures of the account menu, open (D-20261207-013), from the
// synthetic app shell gallery (src/gallery/app-shell-sidebar, ?parity=1:
// made-up plan figures, a made-up organization server, so the foot shows
// Switch account and Sign out). Three surfaces: the wide foot, the collapsed
// rail, the phone-width drawer; dark and light. Headless Chrome, no window.
// The gallery server is this script's own child, on its own port, stopped
// by its exact PID.
// Usage: node capture-account-menu.mjs --root <worktree> --port <n> --prefix before|after --out <dir>
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const root = resolve(arg("--root"));
const port = Number(arg("--port"));
const prefix = arg("--prefix");
const outDir = resolve(arg("--out"));
if (!root || !port || port === 5173 || !prefix || !outDir) throw new Error("--root, --port (not 5173), --prefix and --out are required");

const themes = [{ label: "dark", skin: "pulsatrix" }, { label: "light", skin: "pulsatrix-light" }];
const surfaces = [
  { label: "wide", width: 1280, height: 800, density: "comfortable" },
  { label: "rail", width: 1280, height: 800, density: "icons" },
  { label: "phone", width: 390, height: 844, density: "comfortable", drawer: true },
];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development", BROWSER: "none" },
});
console.log(`gallery pid ${vite.pid} port ${port}`);
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

const notes = [];
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/app-shell-sidebar.html`;
  await waitForServer(base);
  const { chromium } = createRequire(join(root, "package.json"))("playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  for (const theme of themes) for (const surface of surfaces) {
    const context = await browser.newContext({ viewport: { width: surface.width, height: surface.height }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${base}?skin=${theme.skin}&lang=en&parity=1&density=${surface.density}`, { waitUntil: "networkidle" });
    if (surface.drawer) {
      await page.click("[data-drawer-button]");
      await page.waitForSelector("[data-drawer-scrim]");
      await page.waitForTimeout(500);
    }
    const account = page.locator('[data-sidebar-account-rail] button[aria-haspopup="menu"], [data-sidebar-account-row] button[aria-haspopup="menu"], [data-foot-profile] button[aria-haspopup="menu"]').first();
    await account.waitFor({ timeout: 60_000 });
    await account.click();
    const menu = page.locator('[role="menu"]').first();
    await menu.waitFor({ timeout: 10_000 });
    await page.waitForTimeout(600);
    // the rows and hairlines as drawn, and the keyboard's order
    const dom = await menu.evaluate((panel) => ({
      drawn: [...panel.querySelectorAll('[role="separator"], [role="menuitem"]')]
        .filter((node) => node.closest('[role="menu"]') === panel)
        .map((node) => (node.getAttribute("role") === "separator" ? "---" : `${node.getAttribute("data-menu-key") ?? "?"}:${node.textContent?.trim()}`)),
    }));
    const box = await menu.boundingBox();
    const button = await account.boundingBox();
    const left = 0;
    const top = Math.max(0, Math.min(box.y, button.y) - 24);
    const right = Math.min(surface.width, Math.max(box.x + box.width, button.x + button.width) + 32);
    const bottom = Math.min(surface.height, Math.max(box.y + box.height, button.y + button.height) + 16);
    const file = `${prefix}-${surface.label}-${theme.label}.png`;
    await page.screenshot({ path: join(outDir, file), clip: { x: left, y: top, width: right - left, height: bottom - top } });
    notes.push({ file, theme: theme.label, surface: surface.label, drawn: dom.drawn, errors });
    console.log(file, JSON.stringify(dom.drawn), errors.length ? `errors: ${errors.length}` : "");
    await context.close();
  }
  await writeFile(join(outDir, `${prefix}-run.json`), `${JSON.stringify(notes, null, 2)}\n`);
} catch (error) {
  console.error(String(error?.stack ?? error));
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (vite.pid && vite.exitCode === null) {
    process.kill(vite.pid, "SIGTERM");
    console.log(`stopped gallery pid ${vite.pid}`);
  }
}
