// #11475: a jump to a message (the pinned bar, a quoted reply) lands with the
// message in view. The rows of a long thread hold an estimated height until a
// browser draws them, so only a real layout can push the target away.
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startGallery } from "../capture/record-window-gallery.mjs";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || chromium.executablePath();
const available = existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
const suite = available || required ? describe : describe.skip;

suite("a jump lands on its message (#11475)", () => {
  let gallery: Awaited<ReturnType<typeof startGallery>> | undefined;
  let browser: Browser | undefined;

  beforeAll(async () => {
    gallery = await startGallery();
    browser = await chromium.launch({ headless: true, executablePath });
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    gallery?.stop();
  });

  async function open(width: number, layout: string, motion: "reduce" | "no-preference"): Promise<Page> {
    const page = await browser!.newPage({ viewport: { width, height: 900 }, reducedMotion: motion });
    page.setDefaultTimeout(15_000);
    const query = new URLSearchParams({ layout, lang: "en", page: "closed", thread: "long" });
    const url = `${gallery!.base.replace("record-window.html", "interface-layouts.html")}?${query}`;
    const ready = page.locator('[data-mid="a11"] [data-chat-bubble]');
    await page.goto(url);
    // A cold Vite server can invalidate the first document while optimizing dependencies.
    await ready.waitFor({ state: "attached", timeout: 20_000 }).catch(async () => {
      await page.goto(url);
      await ready.waitFor({ state: "attached", timeout: 60_000 });
    });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    return page;
  }

  /** Once the thread is at rest: the pixels of the message hidden above the thread's top or under
   * the message box, and how far its middle is from the middle of what shows. */
  async function landed(page: Page, id: string) {
    await page.evaluate(() => { delete (window as unknown as { __still?: number }).__still; });
    await page.waitForFunction(() => {
      const state = window as unknown as { __top?: number; __still?: number };
      const top = document.querySelector("[data-transcript-viewport]")!.scrollTop;
      state.__still = top === state.__top ? (state.__still ?? 0) + 1 : 0;
      state.__top = top;
      return state.__still > 30;
    }, undefined, { polling: "raf", timeout: 10_000 });
    return page.evaluate((mid) => {
      const pane = document.querySelector("[data-transcript-viewport]")!.getBoundingClientRect();
      const header = document.querySelector("[data-chat-header-bar]")!.getBoundingClientRect();
      const box = document.querySelector("[data-composer-box]")!.getBoundingClientRect();
      const message = document.querySelector(`[data-mid="${mid}"] [data-chat-bubble]`)!.getBoundingClientRect();
      const top = Math.max(pane.top, header.bottom);
      return {
        hidden: Math.round(Math.max(0, top - message.top) + Math.max(0, message.bottom - box.top)),
        offCentre: Math.round(Math.abs((message.top + message.bottom) / 2 - (top + box.top) / 2)),
      };
    }, id);
  }

  for (const layout of ["sagax", "grok", "claude", "dots"]) {
    for (const width of [390, 1440]) {
      for (const motion of ["reduce", "no-preference"] as const) {
        it(`${layout}, ${width}px, motion ${motion}`, async () => {
          const page = await open(width, layout, motion);
          try {
            await page.locator('[data-mid="q11"] button[title="Jump to original message"]').click();
            const quoted = await landed(page, "a6");
            expect.soft(quoted.hidden, "px of the quoted message out of view").toBe(0);
            // 40: the thread's own paddings are not the header's and the box's exact edges
            expect.soft(quoted.offCentre, "px from the quoted message to the middle").toBeLessThanOrEqual(40);
            await page.locator('button[title="Jump to the pinned message"]').click();
            const pinned = await landed(page, "a2");
            expect.soft(pinned.hidden, "px of the pinned message out of view").toBe(0);
            // 40: the thread's own paddings are not the header's and the box's exact edges
            expect.soft(pinned.offCentre, "px from the pinned message to the middle").toBeLessThanOrEqual(40);
          } finally {
            await page.close();
          }
        }, 150_000);
      }
    }
  }

  it("the reader's own scroll ends the landing", async () => {
    const page = await open(1440, "sagax", "reduce");
    try {
      await page.locator('button[title="Jump to the pinned message"]').click();
      await page.mouse.move(900, 450);
      await page.mouse.wheel(0, 700);
      expect((await landed(page, "a2")).offCentre, "the wheel moved the thread away").toBeGreaterThan(200);
    } finally {
      await page.close();
    }
  });
});
