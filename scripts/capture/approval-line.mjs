#!/usr/bin/env node
/**
 * #9889: headless captures of the floating approval of the grok layout
 * (src/gallery/approval-line.html): every kind on its line, long contents and
 * short phones included, hidden from Customize (the whole card), a request
 * read whole after one press, the keyboard on the chevron, and the other
 * layouts for a pixel comparison. Every answer must be in view without a
 * scroll: the run fails otherwise. For each kind it also writes what the line
 * and the card show without a press. Synthetic data only.
 * Headless Chrome, own Vite port (never 5173).
 * Usage: node scripts/capture/approval-line.mjs --out DIR [--tag before|after] [--port N]
 *        [--only case,case] [--layouts-only] [--line-only]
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
const ALL_CASES = ["command", "flags", "parallel", "email", "write", "reviewing", "record", "recordCommand", "secret", "skill", "routine", "profile", "review", "rule"];
const CASES = arg("--only")?.split(",") ?? ALL_CASES;
const skins = [{ id: "daylight", label: "light" }, { id: "midnight", label: "dark" }];
const widths = [{ width: 390, height: 844 }, { width: 390, height: 667 }, { width: 320, height: 568 }, { width: 1440, height: 900 }];
let hidden = 0;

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
    await page.goto(`${base}?${new URLSearchParams({ ...query, width: String(width), height: String(height) })}`, { waitUntil: "load" });
    await page.waitForSelector("[data-shot='chat']", { timeout: 90_000 });
    // a first load may still be bundling: wait for the floating copy too
    await page.waitForSelector("[data-approval-fallback]", { timeout: 30_000 }).catch(() => {});
    await page.evaluate(() => { const scroller = document.querySelector("[data-virtual-root]"); scroller.scrollTop = scroller.scrollHeight; });
    await page.waitForTimeout(700);
    await page.evaluate(() => document.fonts.ready);
    return { context, page };
  };
  // what is on the floating copy without any press, and whether each answer is
  // painted where it stands (nothing to scroll to reach it)
  const report = (page) => page.evaluate(() => {
    const surface = document.querySelector("[data-approval-fallback]");
    if (!surface) return { surface: "none" };
    const inView = (node) => {
      const box = node.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= window.innerHeight && node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    };
    const buttons = [...surface.querySelectorAll("[data-approval-buttons] button")];
    const content = surface.querySelector("[data-approval-line-content]");
    return {
      surface: surface.hasAttribute("data-approval-line") ? "line" : "card",
      answers: buttons.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((button) => button.textContent.trim()),
      answersInView: buttons.length > 0 && buttons.every(inView),
      tool: /(?:Outil|Tool)\s?:?\s*[\w-]+/.test(surface.textContent),
      details: Boolean(surface.querySelector("[data-technical-details] > button")),
      disclosure: Boolean(surface.querySelector("[data-proposal-details] > button")),
      review: Boolean(surface.querySelector("[data-auto-review]")),
      records: surface.querySelectorAll("[data-card-record] > *").length,
      request: Boolean(surface.querySelector("[data-request-text]")),
      ...(content ? { contentHeight: content.clientHeight, contentScrolls: content.scrollHeight > content.clientHeight } : {}),
    };
  });
  const shot = async (query, width, height, name, act) => {
    const { context, page } = await open(query, width, height);
    if (act) await act(page);
    const seen = await report(page);
    if (!seen.answersInView) hidden += 1;
    console.log(`${tag} ${name} ${width}x${height} ${query.skin}: ${JSON.stringify(seen)}`);
    await page.screenshot({ path: join(outDir, `${tag}-${name}-${width}x${height}-${skins.find((skin) => skin.id === query.skin).label}.png`) });
    await context.close();
  };
  for (const { width, height } of process.argv.includes("--layouts-only") ? [] : widths) {
    for (const skin of skins) {
      const query = (extra) => ({ lang: "fr", skin: skin.id, ...extra });
      for (const which of CASES) await shot(query({ case: which }), width, height, which);
      // hidden from Customize: the whole card, the one main floats
      for (const which of CASES) await shot(query({ case: which, hidden: "1" }), width, height, `hidden-${which}`);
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
  for (const layout of process.argv.includes("--line-only") ? [] : ["sagax", "claude", "dots", "duet"]) {
    for (const which of CASES) {
      for (const { width, height } of [widths[0], widths.at(-1)]) {
        for (const skin of skins) {
          const { context, page } = await open({ lang: "fr", skin: skin.id, case: which, layout }, width, height);
          const image = await page.screenshot({ animations: "disabled" });
          const name = `layout-${layout}-${which}-${width}-${skin.label}`;
          hashes.push(`${createHash("sha256").update(image).digest("hex")}  ${name}`);
          await writeFile(join(outDir, `${tag}-${name}.png`), image);
          await context.close();
        }
      }
    }
  }
  await writeFile(join(outDir, `${tag}-layouts.sha256`), `${hashes.join("\n")}\n`);
  await browser.close();
  console.log(`${tag}: ${hidden} shot(s) with an answer out of view`);
  if (hidden) process.exitCode = 1;
} finally {
  vite.kill("SIGTERM");
}
