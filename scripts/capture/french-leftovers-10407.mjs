#!/usr/bin/env node
/**
 * #10407: headless before/after captures of every surface the localization
 * change touches: the sign-in refusal screen, the never-connected start hint,
 * the sidebar's collapsed-section attention line, the Appearance hidden rows,
 * My tool grants' expiry, the usage breakdown's project buckets, the plan
 * usage resets line, a trace's turns line and a project's file sizes.
 * French in light and dark at 390 and 1440 px, before and after; English at
 * 1440 px (after in both skins, before in light) to show what moved there.
 * Real Chrome headless, no window; the galleries answer /api themselves.
 * Run once per side with --tag before|after into the same folder: the
 * before run from a worktree of origin/main carrying the same gallery
 * fixtures, the after run from the change branch.
 * Usage: node scripts/capture/french-leftovers-10407.mjs [--out DIR] [--port N] [--tag before|after]
 * Files: <before|after>/<surface>-<lang>-<light|dark>-<width>.png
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
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "french-leftovers-10407")));
const port = Number(arg("--port", "5395"));
const tag = arg("--tag", "after");
const skins = [{ id: "pulsatrix-light", label: "light" }, { id: "pulsatrix", label: "dark" }];
const FULL_HEIGHT = '[role="dialog"]{height:auto!important;max-height:none!important}[role="dialog"] [data-settings-pane]{overflow:visible!important}[role="dialog"] nav{overflow:visible!important}';

// One entry per surface the change touches. init seeds localStorage before
// the gallery runs; shot names the element to capture ("page" = viewport).
const SURFACES = [
  { name: "pair-sign-in", page: "pair-sign-in.html", query: () => "", wait: () => "main", shot: "page" },
  { name: "shell-start-hint", page: "shell-start-hint.html", query: (tag) => (tag === "before" ? "&hint=before" : ""), wait: () => "main code", shot: "page" },
  {
    name: "sidebar-attention", page: "sidebar.html", query: () => "&unread=1", shot: "page",
    wait: () => "[data-sidebar-section-header]",
    init: () => localStorage.setItem("openmausbot.sidebarCollapsedSections.v1", JSON.stringify(["section:My team"])),
  },
  {
    name: "appearance-hidden", page: "settings-pages.html", query: () => "&section=general&subPage=general.appearance", shot: "dialog",
    wait: () => '[data-settings-row="sidebarHiddenFold"]',
    init: () => localStorage.setItem("sagax.sidebarHidden.v1", JSON.stringify({ items: [{ kind: "bot", id: "bot-1", at: Date.now() }], unhideOnMessage: { people: true, bots: false } })),
  },
  { name: "tool-grants", page: "settings-pages.html", query: () => "&section=security&subPage=security.toolGrants&expSoon=1", shot: "dialog", wait: (lang) => (lang === "fr" ? "text=Expire dans 1 jour" : "text=Expires in 1 day") },
  {
    name: "usage-breakdown-project", page: "settings-pages.html", query: () => "&section=usage&usage=three", shot: "dialog",
    wait: () => '[data-settings-pane]',
    after: async (page, lang) => {
      await page.locator("button", { hasText: lang === "fr" ? "Par projet" : "By project" }).first().click();
      await page.waitForSelector('[data-usage-segments="project"]', { timeout: 15_000 });
    },
  },
  { name: "usage-limits-resets", page: "usage-limits.html", query: () => "&scenario=owner", shot: '[data-gallery-sample="usage"]', wait: () => '[data-settings-group="usage-limits"]' },
  { name: "usage-trace-turns", page: "usage-traces.html", query: () => "&firstOne=1", shot: "page", wait: (lang) => (lang === "fr" ? "text=1 tour" : "text=1 turn") },
  { name: "project-file-sizes", page: "projects.html", query: () => "&view=project", shot: "page", wait: () => "text=brief-client.pdf" },
];

// French: before and after, light and dark, 390 and 1440. English: after in
// both skins and before in light at 1440, the one language check per side.
const SHOTS = [];
for (const side of ["before", "after"]) {
  for (const skin of skins) for (const width of [390, 1440]) SHOTS.push({ lang: "fr", skin, width, tag: side });
}
for (const skin of skins) SHOTS.push({ lang: "en", skin, width: 1440, tag: "after" });
SHOTS.push({ lang: "en", skin: skins[0], width: 1440, tag: "before" });

async function waitForServer(url, ms = 180_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

// vite itself, not through pnpm: a SIGTERM must reach the process that listens
const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } },
);
let viteLog = "";
vite.stdout?.on("data", (chunk) => { viteLog += chunk; });
vite.stderr?.on("data", (chunk) => { viteLog += chunk; });

let browser;
try {
  await waitForServer(`http://127.0.0.1:${port}/src/gallery/pair-sign-in.html`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(join(outDir, tag), { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const { lang, skin, width } of SHOTS.filter((shot) => shot.tag === tag)) {
    for (const surface of SURFACES) {
      const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: skin.label });
      page.on("pageerror", (error) => console.error("page error:", error.stack));
      if (surface.init) await page.addInitScript(surface.init);
      await page.goto(`http://127.0.0.1:${port}/src/gallery/${surface.page}?lang=${lang}&skin=${skin.id}${surface.query(tag)}`, { waitUntil: "networkidle", timeout: 120_000 });
      await page.waitForSelector(surface.wait(lang), { timeout: 60_000 });
      await page.waitForTimeout(500);
      if (surface.after) await surface.after(page, lang);
      const file = join(outDir, tag, `${surface.name}-${lang}-${skin.label}-${width}.png`);
      if (surface.shot === "page") await page.screenshot({ path: file });
      else if (surface.shot === "dialog") {
        await page.addStyleTag({ content: FULL_HEIGHT });
        await page.locator('[role="dialog"]').first().screenshot({ path: file });
      } else await page.locator(surface.shot).first().screenshot({ path: file });
      await page.close();
      console.log("wrote", file);
    }
  }
} catch (failure) {
  console.error(failure);
  console.error(viteLog.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}