#!/usr/bin/env node
/**
 * Headless screenshots of a record's window outside the app (M-20261210-006):
 * the record window inside the app (a record put back from its window, the
 * way a record is inside the desktop app since D-20261210-023) with « Open in
 * a window » beside its close, the page's own « ⋯ » entry of the same words
 * and glyph drawn beside it, the record's own desktop window (the same record
 * window filling it, with « Put back in the app »), and that one window
 * reused: the app's next record in it, the one before under its back arrow
 * (two records in its history), dark and light, French and English. The
 * desktop bridge is a stub in the page: no window opens. Synthetic data only
 * (src/gallery/record-window.html). Headless Chrome, never the owner's 5173.
 * Usage: node scripts/capture/record-own-window.mjs [--out DIR] [--lang fr|en|both]
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { MARK, WINDOW, captureOptions, skins, startGallery } from "./record-window-gallery.mjs";

const { outDir, langs } = captureOptions("record-own-window");

let browser;
let gallery;
try {
  gallery = await startGallery();
  const { base } = gallery;
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  for (const lang of langs) {
    for (const { id, label } of skins) {
      // inside the app: the window placed right of the page's menu, so both controls show
      {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
        await context.addInitScript(() => {
          try { localStorage.setItem("sagax.recordWindows.v1", JSON.stringify({ "nimbus_desk/ticket": { w: 1060, h: 780, x: 340, y: 60 } })); } catch { /* none */ }
        });
        const page = await context.newPage();
        await page.route("https://desk.example/mark.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: MARK }));
        page.on("pageerror", (error) => console.error("page error:", String(error).slice(0, 400)));
        // a chip opens its record outside in the desktop app: the window inside is a record put back
        await page.goto(`${base}?${new URLSearchParams({ skin: id, lang, scene: "ticket", desktop: "1", returned: "1" })}`);
        await page.waitForSelector(`${WINDOW}[data-record-state="card"] [data-record-own-window-open]`, { timeout: 60_000 });
        await page.waitForTimeout(300);
        const path = join(outDir, `inside-${label}-${lang}.png`);
        await page.screenshot({ path, animations: "disabled" });
        console.log(path);
        const head = join(outDir, `inside-head-${label}-${lang}.png`);
        await page.locator(`${WINDOW} [data-record-window-head]`).first().screenshot({ path: head, animations: "disabled" });
        console.log(head);
        await context.close();
      }
      // the record's own window, at a size a person would give it
      {
        const context = await browser.newContext({ viewport: { width: 1180, height: 780 }, deviceScaleFactor: 2 });
        const page = await context.newPage();
        await page.route("https://desk.example/mark.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: MARK }));
        page.on("pageerror", (error) => console.error("page error:", String(error).slice(0, 400)));
        await page.goto(`${base}?${new URLSearchParams({ skin: id, lang, scene: "own-window" })}`);
        await page.waitForSelector(`[data-record-window-own][data-record-state="card"] [data-record-own-window-back]`, { timeout: 60_000 });
        await page.waitForTimeout(300);
        const path = join(outDir, `own-window-${label}-${lang}.png`);
        await page.screenshot({ path, animations: "disabled" });
        console.log(path);
        await context.close();
      }
      // the one record window reused (D-20261210-023): a company first, then the ticket in its place
      {
        const context = await browser.newContext({ viewport: { width: 1180, height: 780 }, deviceScaleFactor: 2 });
        const page = await context.newPage();
        await page.route("https://desk.example/mark.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: MARK }));
        page.on("pageerror", (error) => console.error("page error:", String(error).slice(0, 400)));
        await page.goto(`${base}?${new URLSearchParams({ skin: id, lang, scene: "own-window", history: "2" })}`);
        await page.waitForSelector(`[data-record-window-own][data-record-window="nimbus_desk/ticket"][data-record-state="card"] [data-record-own-window-back]`, { timeout: 60_000 });
        await page.waitForTimeout(400);
        const path = join(outDir, `reused-${label}-${lang}.png`);
        await page.screenshot({ path, animations: "disabled" });
        console.log(path);
        await context.close();
      }
    }
  }
} finally {
  await browser?.close();
  gallery?.stop();
}
