#!/usr/bin/env node
/**
 * #9889: headless captures of the floating approval of the grok layout
 * (src/gallery/approval-line.html): every kind on its line, hidden from
 * Customize, a request read whole after one press, the keyboard on the
 * chevron, and the other layouts for a pixel comparison. Synthetic data only.
 * Headless Chrome, own Vite port (never 5173).
 * Usage: node scripts/capture/approval-line.mjs --out DIR [--tag before|after] [--port N]
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "output", "approval-line"));
const tag = arg("--tag") ?? "after";
const port = Number(arg("--port") ?? 5423);
if (port === 5173) throw new Error("port 5173 is never used");
const CASES = ["command", "flags", "parallel", "skill", "routine", "profile", "review", "rule"];
const skins = [{ id: "daylight", label: "light" }, { id: "midnight", label: "dark" }];
const widths = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "ignore", "ignore"], env: { ...process.env, NODE_ENV: "development" },
});
const base = `http://127.0.0.1:${port}/src/gallery/approval-line.html`;
try {
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  for (let i = 0; i < 360; i += 1) {
    try { if ((await fetch(base)).status < 500) break; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const open = async (query, width, height) => {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.on("pageerror", (error) => console.log(`page error ${query.case}: ${error.message}`));
    await page.goto(`${base}?${new URLSearchParams({ ...query, width: String(width) })}`, { waitUntil: "load" });
    await page.waitForSelector("[data-shot='chat']", { timeout: 90_000 });
    await page.evaluate(() => { const scroller = document.querySelector("[data-virtual-root]"); scroller.scrollTop = scroller.scrollHeight; });
    await page.waitForTimeout(700);
    await page.evaluate(() => document.fonts.ready);
    return { context, page };
  };
  const report = (page) => page.evaluate(() => {
    const surface = document.querySelector("[data-approval-fallback]");
    if (!surface) return { surface: "none" };
    const answers = [...surface.querySelectorAll("[data-approval-buttons] button")]
      .map((button) => ({ label: button.textContent.trim(), top: button.getBoundingClientRect().top }))
      .sort((a, b) => a.top - b.top).map((entry) => entry.label);
    return { surface: surface.hasAttribute("data-approval-line") ? "line" : "card", answers, request: Boolean(surface.querySelector("[data-request-text]")) };
  });
  const shot = async (query, width, height, name, act) => {
    const { context, page } = await open(query, width, height);
    if (act) await act(page);
    console.log(`${tag} ${name} ${width} ${query.skin}: ${JSON.stringify(await report(page))}`);
    await page.screenshot({ path: join(outDir, `${tag}-${name}-${width}-${skins.find((skin) => skin.id === query.skin).label}.png`) });
    await context.close();
  };
  for (const { width, height } of widths) {
    for (const skin of skins) {
      const query = (extra) => ({ lang: "fr", skin: skin.id, ...extra });
      for (const which of CASES) await shot(query({ case: which }), width, height, which);
      for (const which of ["command", "parallel"]) await shot(query({ case: which, hidden: "1" }), width, height, `hidden-${which}`);
      await shot(query({ case: "review" }), width, height, "review-pressed", async (page) => {
        const press = page.locator("[data-approval-fallback] [data-decision='review']");
        if (await press.count()) await press.click();
        else console.log(`${tag} review ${width}: no request button on the floating copy`);
        await page.waitForTimeout(500);
      });
      await shot(query({ case: "flags" }), width, height, "keyboard", async (page) => {
        const fold = page.locator("[data-approval-fallback] [data-approval-line-fold]");
        if (!await fold.count()) return;
        await fold.focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(400);
        console.log(`${tag} focus after Enter on the chevron ${width} ${skin.label}:`, await page.evaluate(() => document.activeElement?.hasAttribute("data-approval-line-fold") ? "chevron" : document.activeElement?.tagName));
      });
    }
  }
  // the other layouts must not move by a pixel: hashed here, compared by the caller
  const hashes = [];
  for (const layout of ["sagax", "claude", "dots", "duet"]) {
    for (const which of CASES) {
      for (const { width, height } of widths) {
        const { context, page } = await open({ lang: "fr", skin: "daylight", case: which, layout }, width, height);
        const image = await page.screenshot({ animations: "disabled" });
        const name = `layout-${layout}-${which}-${width}`;
        hashes.push(`${createHash("sha256").update(image).digest("hex")}  ${name}`);
        await writeFile(join(outDir, `${tag}-${name}.png`), image);
        await context.close();
      }
    }
  }
  await writeFile(join(outDir, `${tag}-layouts.sha256`), `${hashes.join("\n")}\n`);
  await browser.close();
} finally {
  vite.kill("SIGTERM");
}
