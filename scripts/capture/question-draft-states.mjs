#!/usr/bin/env node
/**
 * Captures of the question card states of #10167 (the gallery
 * src/gallery/question-draft-states.html), at 390 and 1440 px, light and
 * dark, French and English: the open card (its header), a multiple choice
 * whose send is refused, a long form reloaded half way and its review step.
 * Headless Chromium only: no window opens.
 * Usage: node scripts/capture/question-draft-states.mjs --out DIR --tag before|after [--port N]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "output", "question-draft-states"));
const tag = arg("--tag") ?? "after";
const port = Number(arg("--port") ?? 5422);
if (port === 5173) throw new Error("port 5173 is never used");
const skins = [{ id: "daylight", label: "light" }, { id: "midnight", label: "dark" }];
const widths = [{ width: 390, height: 780 }, { width: 1440, height: 900 }];

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "ignore", "ignore"], env: { ...process.env, NODE_ENV: "development" },
});
const base = `http://127.0.0.1:${port}/src/gallery/question-draft-states.html`;
try {
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  for (let i = 0; i < 240; i += 1) {
    try { if ((await fetch(base)).status < 500) break; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  for (const { width, height } of widths) {
    for (const skin of skins) {
      for (const lang of ["fr", "en"]) {
        const open = async (which) => {
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
          page.on("pageerror", (error) => console.error(`page error ${which}: ${error.message}`));
          await page.goto(`${base}?${new URLSearchParams({ case: which, lang, skin: skin.id, width: String(width) })}`, { waitUntil: "load" });
          await page.waitForSelector("[data-pinned-body]", { timeout: 60_000 });
          await page.evaluate(() => document.fonts.ready);
          return page;
        };
        const shot = async (page, state) => {
          await page.waitForTimeout(500);
          await page.screenshot({ path: join(outDir, `${tag}-${state}-${width}-${skin.label}-${lang}.png`) });
        };
        const multi = await open("multi");
        await shot(multi, "header");
        const boxes = multi.locator("[role='checkbox']");
        await boxes.nth(0).click();
        await boxes.nth(2).click();
        await multi.locator("[data-sheet-send]").first().click();
        await multi.waitForTimeout(900);
        console.log(`checked after a refused send (${width} ${skin.label} ${lang}):`, await multi.locator("[role='checkbox'][aria-checked='true']").count(), "failure line:", await multi.locator("[role='alert']").count());
        await shot(multi, "refused");
        await multi.close();

        // words of their own under "Something else": after a reload and after
        // a refused send, what will be sent is what the card shows
        const words = lang === "fr" ? "aussi les tests lents" : "the slow tests too";
        for (const [state, after] of [
          ["words-reload", async (page) => { await page.reload({ waitUntil: "load" }); await page.waitForSelector("[role='checkbox']", { timeout: 60_000 }); }],
          ["words-refused", async (page) => { await page.locator("[data-sheet-send]").first().click(); await page.waitForTimeout(900); }],
        ]) {
          const page = await open("multi");
          await page.evaluate(() => sessionStorage.clear());
          await page.reload({ waitUntil: "load" });
          await page.waitForSelector("[role='checkbox']", { timeout: 60_000 });
          const rows = page.locator("[role='checkbox']");
          await rows.nth(0).click();
          await rows.nth(4).click();
          await page.locator("textarea").first().fill(words);
          await after(page);
          const field = page.locator("textarea");
          console.log(`${state} (${width} ${skin.label} ${lang}): field`, await field.count() ? await field.first().inputValue() : "absent",
            "row marked:", await rows.nth(4).getAttribute("aria-checked"));
          await shot(page, state);
          await page.close();
        }

        const form = await open("form");
        for (let step = 0; step < 4; step += 1) {
          await form.locator("[data-wizard-body='step'] [data-ask-choice]").first().click();
          await form.waitForTimeout(150);
        }
        await form.reload({ waitUntil: "load" });
        await form.waitForSelector("[data-wizard-body]", { timeout: 60_000 });
        console.log(`step after a reload (${width} ${skin.label} ${lang}):`, await form.locator("[data-wizard-body]").getAttribute("data-wizard-step"));
        await shot(form, "reload");
        for (let step = 0; step < 10; step += 1) {
          if (await form.locator("[data-wizard-body='review']").count()) break;
          await form.locator("[data-wizard-body='step'] [data-ask-choice]").first().click();
          await form.waitForTimeout(150);
        }
        const send = form.locator("[data-wizard-action='submit']");
        const seen = await send.evaluate((node) => {
          const box = node.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return node.contains(hit);
        });
        console.log(`Send button in view on the review (${width} ${skin.label} ${lang}):`, seen);
        await shot(form, "review");
        await form.close();
      }
    }
  }
  await browser.close();
} finally {
  vite.kill("SIGTERM");
}
