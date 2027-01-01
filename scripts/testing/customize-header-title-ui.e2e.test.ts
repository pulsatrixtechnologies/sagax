// #9989: the conversation header in Customize mode, laid out by a real
// browser: the title is drawn as in the chat and hides from the bar beside it.
// happy-dom has no layout, so it cannot see a name squeezed or cut short.
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startGallery } from "../capture/record-window-gallery.mjs";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || chromium.executablePath();
const available = existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
const suite = available || required ? describe : describe.skip;

const TITLE = '[data-chat-header-center] [data-ui-movable="title"]';

suite("conversation header title in Customize mode (#9989)", () => {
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

  async function open(width: number, layout: string, name: "short" | "long", customize: boolean): Promise<Page> {
    const page = await browser!.newPage({ viewport: { width, height: 700 }, reducedMotion: "reduce" });
    const query = new URLSearchParams({ layout, name, lang: "en", page: "closed", ...(customize ? { customize: "1" } : {}) });
    const url = `${gallery!.base.replace("record-window.html", "interface-layouts.html")}?${query}`;
    const ready = page.locator(customize ? TITLE : "[data-chat-header-bar]").first();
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

  for (const layout of ["sagax", "grok", "claude", "dots"]) {
    for (const width of [390, 768, 900, 1024]) {
      for (const name of ["short", "long"] as const) {
        it(`keeps the title readable, as in the chat, and hides it: ${layout}, ${width}px, ${name} name`, async () => {
          const page = await open(width, layout, name, true);
          try {
            const read = (of: Page) => of.evaluate((title) => {
              const pill = document.querySelector<HTMLElement>(title)!;
              const bar = pill.closest<HTMLElement>("[data-chat-header-bar]")!;
              const label = pill.querySelector<HTMLElement>("[data-bot-header-name],[data-crumb-name],[data-dots-thread-head]")!;
              const boxes = [...bar.querySelectorAll(":not(svg *)")].map((node) => {
                const { x, y, width, height } = node.getBoundingClientRect();
                return [node.tagName, x, y, width, height].join();
              }).filter((box) => !box.endsWith(",0,0"));
              const thread = document.querySelector("[data-transcript-viewport]")!;
              // Scrolled to its top, the thread clears the header.
              thread.scrollTop = 0;
              const log = getComputedStyle(thread.firstElementChild!);
              const firstLine = thread.getBoundingClientRect().top + parseFloat(log.borderTopWidth) + parseFloat(log.paddingTop);
              const a = pill.closest("[data-chat-header-center]")!.getBoundingClientRect();
              const b = bar.querySelector("[data-chathead-controls]")!.getBoundingClientRect();
              const frame = pill.querySelector<HTMLElement>("[data-ui-target], [data-bot-header-pill]") ?? pill;
              return {
                labelWidth: label.clientWidth,
                labelFull: label.scrollWidth,
                overControls: a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
                spill: frame.scrollWidth - frame.clientWidth,
                boxes, underBar: firstLine - bar.getBoundingClientRect().bottom,
              };
            }, TITLE);
            const chat = await open(width, layout, name, false);
            const usual = await read(chat).finally(() => chat.close());
            const shown = await read(page);
            // In the chat (#11523) and in the mode (#9989).
            for (const [where, title] of [["chat", usual], ["mode", shown]] as const) {
              expect(title.labelWidth, `px of the name shown, ${where}`).toBeGreaterThanOrEqual(Math.min(title.labelFull, 100));
              expect(title.overControls, where).toBe(false);
              expect(title.spill, where).toBeLessThanOrEqual(1);
            }
            // The header is the chat's own, to the pixel: the mode takes no room from the name.
            expect(shown.labelWidth, "px of the name shown").toBe(usual.labelWidth);
            expect(shown.boxes).toEqual(usual.boxes);
            // -4: a 60px bar over the thread's 56px of top padding, as outside the mode.
            expect(shown.underBar, "the thread can scroll clear of the header").toBeGreaterThanOrEqual(-4);
            // A real mouse click: fails when another element covers the button.
            const eye = page.locator('[data-ui-customize-bar="title"] [data-ui-movable-hide]');
            const target = page.locator(`${TITLE} [data-ui-target]`).first();
            await target.click({ timeout: 5_000 });
            // The name can be an element of its own in the title: a second touch selects the title.
            await eye.waitFor({ timeout: 500 }).catch(() => target.click({ timeout: 5_000 }));
            await eye.click({ timeout: 5_000 });
            await page.locator(TITLE).waitFor({ state: "detached", timeout: 5_000 });
            expect(await page.locator("html[data-ui-customize]").count()).toBe(1);
          } finally {
            await page.close();
          }
        }, 150_000);
      }
    }
  }

  for (const width of [390, 768, 900, 1440]) {
    it(`shows a short bot name whole outside the mode: claude, ${width}px`, async () => {
      const page = await open(width, "claude", "short", false);
      try {
        const name = page.locator("[data-chat-breadcrumb] > [data-crumb-name]");
        expect(await name.textContent()).toBe("Atlas");
        expect(await name.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      } finally {
        await page.close();
      }
    }, 150_000);
  }
});
