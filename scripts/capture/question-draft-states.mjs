#!/usr/bin/env node
/**
 * Captures of the question card states of #10167 (the gallery
 * src/gallery/question-draft-states.html), on short and tall phones (390 x
 * 568, 667, 844 and 320 x 568) and at 1440 px, light and dark, French and
 * English: the open card (its header), a multiple choice whose send is
 * refused, words of their own after a reload, a refused send and a send from
 * the composer, a long form reloaded half way and its review step. Words that
 * will be sent must be in view without a scroll: the run fails otherwise.
 * Headless Chromium only: no window opens.
 * #10629: a checked choice that scrolled under the foot must be counted there.
 * Usage: node scripts/capture/question-draft-states.mjs --out DIR --tag before|after [--port N]
 *   [--sizes 320x568,...] [--langs fr,en] [--states words-refused,...] (states: that list alone)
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
const widths = [{ width: 390, height: 568 }, { width: 390, height: 667 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 1440, height: 900 }];
const only = (name, of) => { const wanted = arg(name)?.split(","); return (entry) => !wanted || wanted.includes(of(entry)); };
const states = arg("--states")?.split(",");
let hidden = 0;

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
  for (const { width, height } of widths.filter(only("--sizes", (entry) => `${entry.width}x${entry.height}`))) {
    for (const skin of skins) {
      for (const lang of ["fr", "en"].filter(only("--langs", (entry) => entry))) {
        const size = `${width}x${height}`;
        const open = async (which, extra = {}) => {
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
          page.on("pageerror", (error) => console.error(`page error ${which}: ${error.message}`));
          const url = `${base}?${new URLSearchParams({ case: which, lang, skin: skin.id, width: String(width), ...extra })}`;
          // a busy machine can drop the first answer while it still bundles
          for (let tries = 1; ; tries += 1) {
            try { await page.goto(url, { waitUntil: "load" }); break; } catch (error) {
              if (tries === 4) throw error;
              await page.waitForTimeout(2_000);
            }
          }
          await page.waitForSelector("[data-pinned-body]", { timeout: 60_000 });
          await page.evaluate(() => document.fonts.ready);
          return page;
        };
        const shot = async (page, state) => {
          await page.waitForTimeout(500);
          await page.screenshot({ path: join(outDir, `${tag}-${state}-${size}-${skin.label}-${lang}.png`) });
        };
        const reload = async (page) => {
          await page.reload({ waitUntil: "load" });
          await page.waitForSelector("[role='checkbox']", { timeout: 60_000 });
          await page.evaluate(() => document.fonts.ready);
        };
        /** A fresh card: nothing kept from the run before. */
        const fresh = async (which, extra) => {
          const page = await open(which, extra);
          await page.evaluate(() => sessionStorage.clear());
          await reload(page);
          return page;
        };
        /** Painted on top at its top, middle and bottom, with no scroll. */
        const inView = (locator) => locator.evaluate((node) => {
          const box = node.getBoundingClientRect();
          return [box.top + 3, box.top + box.height / 2, box.bottom - 3]
            .every((y) => y > 0 && y < window.innerHeight && node.contains(document.elementFromPoint(box.left + box.width / 2, y)));
        });
        if (!states) {
        const multi = await fresh("multi");
        await shot(multi, "header");
        const boxes = multi.locator("[role='checkbox']");
        await boxes.nth(0).click();
        await boxes.nth(2).click();
        await multi.locator("[data-sheet-send]").first().click();
        await multi.waitForTimeout(900);
        console.log(`checked after a refused send (${size} ${skin.label} ${lang}):`, await multi.locator("[role='checkbox'][aria-checked='true']").count(), "failure line:", await multi.locator("[role='alert']").count());
        await shot(multi, "refused");
        await multi.close();
        }

        // words of their own under "Something else": after a reload, a refused
        // send and a send from the composer, what will be sent is in view
        const words = lang === "fr" ? "aussi les tests lents avant de fusionner" : "the slow tests too, before merging";
        const long = Array.from({ length: 6 }, () => words).join(". ");
        const send = (page) => page.locator("[data-sheet-send]").first();
        const refuse = async (page) => { await send(page).click(); await page.waitForTimeout(900); };
        const typed = (text) => async (page) => {
          const rows = page.locator("[data-pinned-body] [role='checkbox']");
          await rows.nth(0).click();
          await rows.last().click();
          await page.locator("[data-pinned-body] textarea").fill(text);
        };
        const fromComposer = async (page) => {
          const rows = page.locator("[data-pinned-body] [role='checkbox']");
          await rows.nth(0).click();
          await rows.last().click();
          const composer = page.locator("[data-tour='composer'] textarea");
          await composer.fill(words);
          await composer.press("Enter");
          await page.waitForTimeout(900);
        };
        /** Both questions of the set answered, then back on the one with words. */
        const fromComposerSet = async (page) => {
          await fromComposer(page);
          await page.locator("[data-pinned-body] [role='checkbox']").first().click();
          await page.locator("[data-pinned-body] [role='tab']").first().click();
        };
        for (const [state, which, extra, act] of [
          ["words-typed", "multi", {}, typed(words)],
          ["words-long", "multi", {}, typed(long)],
          ["words-reload", "multi", {}, async (page) => { await typed(words)(page); await reload(page); }],
          ["words-refused", "multi", {}, async (page) => { await typed(words)(page); await refuse(page); }],
          ["composer-refused", "multi", { composer: "1" }, fromComposer],
          ["composer-set-reload", "set", { composer: "1" }, async (page) => { await fromComposerSet(page); await reload(page); }],
          ["set-refused", "set", { composer: "1" }, async (page) => { await fromComposerSet(page); await refuse(page); }],
        ].filter(only("--states", ([state]) => state))) {
          const page = await fresh(which, extra);
          await act(page);
          await page.waitForTimeout(500);
          const field = page.locator("[data-pinned-body] textarea");
          const value = await field.count() ? await field.inputValue() : "absent";
          const fieldSeen = value !== "absent" && await inView(field);
          const sendSeen = await send(page).count() ? await inView(send(page)) : false;
          let unseen = 0;
          for (const box of await page.locator("[data-pinned-body] [role='checkbox'][aria-checked='true']").all()) if (!(await inView(box))) unseen += 1;
          const note = page.locator("[data-question-foot] [data-sheet-send-note]");
          const counted = await note.count() ? await note.innerText() : "";
          if (!fieldSeen || !sendSeen || (unseen && !counted)) hidden += 1;
          console.log(`${tag} ${state} (${size} ${skin.label} ${lang}): words ${value === "absent" ? "absent" : "kept"}, field in view ${fieldSeen}, send in view ${sendSeen}, checked rows out of view ${unseen}, foot says "${counted}"`);
          await shot(page, state);
          await page.close();
        }

        if (states) continue;
        const form = await open("form");
        for (let step = 0; step < 4; step += 1) {
          await form.locator("[data-wizard-body='step'] [data-ask-choice]").first().click();
          await form.waitForTimeout(150);
        }
        await form.reload({ waitUntil: "load" });
        await form.waitForSelector("[data-wizard-body]", { timeout: 60_000 });
        console.log(`step after a reload (${size} ${skin.label} ${lang}):`, await form.locator("[data-wizard-body]").getAttribute("data-wizard-step"));
        await shot(form, "reload");
        for (let step = 0; step < 10; step += 1) {
          if (await form.locator("[data-wizard-body='review']").count()) break;
          await form.locator("[data-wizard-body='step'] [data-ask-choice]").first().click();
          await form.waitForTimeout(150);
        }
        const submit = form.locator("[data-wizard-action='submit']");
        const seen = await submit.evaluate((node) => {
          const box = node.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return node.contains(hit);
        });
        console.log(`Send button in view on the review (${size} ${skin.label} ${lang}):`, seen);
        await shot(form, "review");
        await form.close();
      }
    }
  }
  await browser.close();
  console.log(`${tag}: ${hidden} state(s) with the words or the send out of view`);
  if (hidden) process.exitCode = 1;
} finally {
  vite.kill("SIGTERM");
}
