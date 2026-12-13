// The message box paints its text through a mirror laid over a transparent
// textarea. The hint ("Message Name") and the typed text must sit on the line
// the caret is on. In 0.8.202 the mirror kept the draft's own line ahead of
// the hint, and the hint, a block, started under it: one line too low and cut
// by the field's edge, while the line beside the + button looked empty
// (M-20261211-026). happy-dom has no layout, so this is measured in a real
// browser, headless, on the gallery's real ChatView and Composer, in the dark
// and the light skin, at desktop width and at 390 px with a touch pointer
// (a 24 px line), while a turn is running.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a chrome-headless-shell or Chrome binary). Without one it is skipped with
// a notice; SAGAX_UI_E2E=1 makes the missing browser a failure.
// SAGAX_COMPOSER_TEXT_LAYER_OUT keeps a capture of every state.
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping composer-text-layer ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;
const outDir = process.env.SAGAX_COMPOSER_TEXT_LAYER_OUT ? resolve(root, process.env.SAGAX_COMPOSER_TEXT_LAYER_OUT) : "";

const SKINS = [
  { id: "pulsatrix", label: "dark" },
  { id: "pulsatrix-light", label: "light" },
];
const VIEWS = [
  { name: "desktop", width: 1280, height: 800, touch: false },
  { name: "phone", width: 390, height: 844, touch: true },
];
// The hidden sizing probe is also a textarea. Click and measure only the editable field.
const FIELD = '[data-tour="composer"] textarea:not([aria-hidden])';

/** Where the mirror paints its text, against the textarea's first line. */
const layers = () => {
  const editor = document.querySelector('[data-tour="composer"] .mention-editor')!;
  const input = editor.querySelector<HTMLTextAreaElement>("textarea:not([aria-hidden])")!;
  const mirror = editor.querySelector<HTMLElement>(".mention-editor-mirror")!;
  const hint = mirror.querySelector<HTMLElement>(".mention-editor-placeholder");
  const style = getComputedStyle(input);
  const lineHeight = Number.parseFloat(style.lineHeight);
  const caretLineMiddle = input.getBoundingClientRect().top + Number.parseFloat(style.borderTopWidth)
    + Number.parseFloat(style.paddingTop) - input.scrollTop + lineHeight / 2;
  const middles: number[] = [];
  let lowest = Number.NEGATIVE_INFINITY;
  const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    // the zero-width mark and the trailing line break paint nothing
    if (!node.nodeValue || !node.nodeValue.replace(/[​\n]/g, "")) continue;
    if (getComputedStyle(node.parentElement!).display === "none") continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.width <= 0) continue;
      middles.push(rect.top + rect.height / 2);
      lowest = Math.max(lowest, rect.bottom);
    }
  }
  return {
    hintShown: Boolean(hint && getComputedStyle(hint).display !== "none"),
    lines: new Set(middles.map((middle) => Math.round(middle))).size,
    // 0 when the first painted line is the caret's line; one line height when it is a line too low
    firstLineOffset: middles.length ? Math.min(...middles) - caretLineMiddle : Number.NaN,
    // above 0 when the field's edge cuts the painted text
    cutBelow: middles.length ? lowest - mirror.getBoundingClientRect().bottom : Number.NaN,
    lineHeight,
    fieldHeight: input.getBoundingClientRect().height,
    working: Boolean(document.querySelector(".turn-presence")),
  };
};

suite("the message box draws its text on the caret's line", () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "composer-text-layer-e2e-"));
  let gallery: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  /** Two frames: a key writes the mirror on the next frame. */
  const settle = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))));

  async function read(page: Page, name: string) {
    await settle(page);
    if (outDir) {
      mkdirSync(outDir, { recursive: true });
      await page.screenshot({ path: join(outDir, `${name}.png`), animations: "disabled" });
    }
    return page.evaluate(layers);
  }

  beforeAll(async () => {
    gallery = await createServer({ root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
    await gallery.listen();
    const address = gallery.httpServer!.address();
    const port = typeof address === "object" && address ? address.port : 0;
    // the real ChatView on a synthetic store, its bot busy on a turn
    base = `http://127.0.0.1:${port}/src/gallery/page-chat-real.html?lang=en&ask=1&busy=1`;
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
    // a throwaway load: Vite optimizes dependencies on the first visit
    const warm = await browser.newPage();
    warm.setDefaultTimeout(300_000);
    await warm.goto(`${base}&skin=pulsatrix`, { waitUntil: "load" });
    await warm.waitForSelector(FIELD).catch(async () => {
      await warm.goto(`${base}&skin=pulsatrix`, { waitUntil: "load" });
      await warm.waitForSelector(FIELD);
    });
    await warm.close();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await gallery?.close();
    await removeTempDir(cacheDir);
  });

  for (const skin of SKINS) {
    for (const view of VIEWS) {
      it(`paints the hint and the typed text on the first line, uncut, in the ${skin.label} skin at ${view.width} px`, async () => {
        const context = await browser!.newContext({ viewport: { width: view.width, height: view.height }, hasTouch: view.touch, isMobile: view.touch, deviceScaleFactor: 2 });
        context.setDefaultTimeout(120_000);
        try {
          const page = await context.newPage();
          await page.goto(`${base}&skin=${skin.id}`, { waitUntil: "load" });
          await page.waitForSelector(FIELD);
          await page.waitForSelector(".turn-presence");
          await page.evaluate(() => document.fonts.ready);
          const name = (state: string) => `${skin.label}-${view.name}-${state}`;

          // The empty field, as a person finds it while the bot answers.
          const empty = await read(page, name("empty"));
          expect(empty.working).toBe(true);
          expect(empty.hintShown).toBe(true);
          expect(empty.lines).toBe(1);
          expect(Math.abs(empty.firstLineOffset), `the hint is ${empty.firstLineOffset} px off the caret's line (a line is ${empty.lineHeight} px)`).toBeLessThanOrEqual(1);
          expect(empty.cutBelow, "the field's edge cuts the hint").toBeLessThanOrEqual(0.5);

          await page.locator(FIELD).click();
          await page.keyboard.type("One typed line");
          const one = await read(page, name("one-line"));
          expect(one.hintShown).toBe(false);
          expect(one.lines).toBe(1);
          expect(Math.abs(one.firstLineOffset)).toBeLessThanOrEqual(1);
          expect(one.cutBelow).toBeLessThanOrEqual(0.5);
          // the hint takes no more room than a typed line
          expect(one.fieldHeight).toBe(empty.fieldHeight);

          for (const more of ["second line", "third line"]) {
            await page.keyboard.press("Shift+Enter");
            await page.keyboard.type(more);
          }
          const three = await read(page, name("three-lines"));
          expect(three.lines).toBe(3);
          expect(Math.abs(three.firstLineOffset)).toBeLessThanOrEqual(1);
          expect(three.cutBelow).toBeLessThanOrEqual(0.5);
          expect(three.fieldHeight).toBe(empty.fieldHeight + 2 * empty.lineHeight);

          // Deleting the draft by keys brings the hint back through the path
          // that writes the text nodes without a render.
          await page.keyboard.press("ControlOrMeta+A");
          await page.keyboard.press("Backspace");
          const cleared = await read(page, name("emptied-by-keys"));
          expect(cleared.hintShown).toBe(true);
          expect(Math.abs(cleared.firstLineOffset)).toBeLessThanOrEqual(1);
          expect(cleared.cutBelow).toBeLessThanOrEqual(0.5);
          expect(cleared.fieldHeight).toBe(empty.fieldHeight);
        } finally {
          await context.close();
        }
      }, 240_000);
    }
  }
});
