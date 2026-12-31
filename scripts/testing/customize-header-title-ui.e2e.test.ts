// #9989: the conversation header in Customize mode, laid out by a real
// browser. happy-dom has no layout, so it cannot see a title squeezed to one
// letter, a Hide button under its neighbour or a name cut short.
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
    // Reduced motion stills the mode's tremble, so a click finds a stable button.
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
    for (const width of [390, 768, 900]) {
      for (const name of ["short", "long"] as const) {
        it(`keeps the title readable and its Hide clickable: ${layout}, ${width}px, ${name} name`, async () => {
          const page = await open(width, layout, name, true);
          try {
            const shown = await page.evaluate((title) => {
              const pill = document.querySelector<HTMLElement>(title)!;
              const bar = pill.closest<HTMLElement>("[data-chat-header-bar]")!;
              const label = pill.querySelector<HTMLElement>("[data-bot-header-name],[data-crumb-name],[data-dots-thread-head]")!;
              const a = pill.getBoundingClientRect();
              const b = bar.querySelector("[data-chathead-controls]")!.getBoundingClientRect();
              const thread = document.querySelector("[data-transcript-viewport]")!;
              // The extra rows float. Scrolled to its top, the thread still clears them.
              thread.scrollTop = 0;
              const log = getComputedStyle(thread.firstElementChild!);
              const firstLine = thread.getBoundingClientRect().top + parseFloat(log.borderTopWidth) + parseFloat(log.paddingTop);
              return {
                labelWidth: label.clientWidth,
                labelFull: label.scrollWidth,
                overControls: a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
                spill: pill.scrollWidth - pill.clientWidth,
                underBar: firstLine - bar.getBoundingClientRect().bottom,
              };
            }, TITLE);
            expect(shown.labelWidth, "px of the name shown").toBeGreaterThanOrEqual(Math.min(shown.labelFull, 100));
            expect(shown.overControls).toBe(false);
            expect(shown.spill).toBeLessThanOrEqual(1);
            // The dashed outlines sit 3px outside each row. A 4px row gap lets
            // them cross, and the Dots mascot (pulled up by its own margin)
            // sits on the controls' outline. The painted edges must clear.
            const clearance = await page.evaluate((title) => {
              const outline = (el: Element) => {
                const style = getComputedStyle(el);
                return (parseFloat(style.outlineWidth) || 0) + (parseFloat(style.outlineOffset) || 0);
              };
              const pill = document.querySelector<HTMLElement>(title)!;
              const bar = pill.closest<HTMLElement>("[data-chat-header-bar]")!;
              if (!bar.hasAttribute("data-title-second-row")) return null;
              const controls = [...bar.querySelectorAll<HTMLElement>("[data-chathead-controls] .ui-movable")];
              const controlBottom = Math.max(...controls.map((el) => el.getBoundingClientRect().bottom + outline(el)));
              const head = bar.querySelector<HTMLElement>("[data-dots-thread-head]");
              return {
                outlineGap: pill.getBoundingClientRect().top - outline(pill) - controlBottom,
                mascotGap: head ? head.getBoundingClientRect().top - controlBottom : null,
              };
            }, TITLE);
            if (clearance) {
              expect(clearance.outlineGap, "px between the title outline and the controls' outlines").toBeGreaterThanOrEqual(2);
              if (clearance.mascotGap != null) {
                expect(clearance.mascotGap, "px between the mascot and the controls' outlines").toBeGreaterThanOrEqual(2);
              }
            }
            // -4: a 60px bar over the thread's 56px of top padding, as outside the mode.
            expect(shown.underBar, "the thread can scroll clear of the header").toBeGreaterThanOrEqual(-4);
            // A real mouse click: fails when another element covers the button.
            await page.locator(`${TITLE} > [data-ui-movable-hide]`).click({ timeout: 5_000 });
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
