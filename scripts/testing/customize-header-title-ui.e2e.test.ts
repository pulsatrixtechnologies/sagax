// #9989: the conversation header in Customize mode, laid out by a real
// browser. happy-dom has no layout, so it cannot see a title squeezed to one
// letter, a Hide button under its neighbour or a name cut short.
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { contrastRatio, toHex } from "../../src/lib/color-contrast.ts";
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

  async function open(width: number, layout: string, name: "short" | "long", customize: boolean, skin?: string): Promise<Page> {
    // Reduced motion stills the mode's tremble, so a click finds a stable button.
    const page = await browser!.newPage({ viewport: { width, height: 700 }, reducedMotion: "reduce" });
    const query = new URLSearchParams({ layout, name, lang: "en", page: "closed", ...(customize ? { customize: "1" } : {}), ...(skin ? { skin } : {}) });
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

  it("reserves the dock and one gap in CSS pixels at every text size (#11533)", async () => {
    const page = await open(1440, "sagax", "short", false);
    try {
      for (const zoom of [1, 1.1, 1.25]) {
        await page.evaluate((scale) => { document.documentElement.style.zoom = String(scale); }, zoom);
        await page.waitForTimeout(200);
        const difference = await page.evaluate(() => {
          const dock = document.querySelector<HTMLElement>("[data-composer-dock]")!;
          const log = document.querySelector("[data-transcript-viewport]")!;
          return parseFloat(getComputedStyle(log).scrollPaddingBottom) - dock.offsetHeight;
        });
        expect(Math.abs(difference - 12)).toBeLessThanOrEqual(1);
      }
    } finally { await page.close(); }
  }, 90_000);

  for (const layout of ["sagax", "grok"]) {
    for (const name of ["short", "long"] as const) {
      it(`keeps the ${name} name clear of controls outside Customize in ${layout} (#11523)`, async () => {
        const page = await open(900, layout, name, false);
        try {
          for (const expanded of [false, true]) {
            const panel = page.locator("[data-chat-bot-panel]");
            if (expanded) await panel.click();
            await page.waitForSelector(`[data-chat-bot-panel][aria-expanded="${expanded}"]`);
            for (const width of [900, 1024, 700, 768, 800, 840, 880, 960, 1100]) {
              await page.setViewportSize({ width, height: 700 });
              await page.waitForTimeout(150);
              const [visible, full, gap] = await page.evaluate(() => {
                const label = document.querySelector<HTMLElement>("[data-bot-header-name]")!;
                const pill = label.closest("[data-bot-header-pill]")!;
                const controls = document.querySelector("[data-chathead-controls]")!;
                return [label.clientWidth, label.scrollWidth, controls.getBoundingClientRect().left - pill.getBoundingClientRect().right] as const;
              });
              expect(visible, String(width)).toBeGreaterThanOrEqual(name === "short" ? full : width === 900 || width === 1024 ? 100 : 1);
              expect(gap).toBeGreaterThanOrEqual(0);
            }
          }
        } finally { await page.close(); }
      }, 90_000);
    }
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
                chevron: pill.querySelector("[data-dots-open-profile] > svg")?.getBoundingClientRect().width ?? 13,
                underBar: firstLine - bar.getBoundingClientRect().bottom,
              };
            }, TITLE);
            expect(shown.labelWidth, "px of the name shown").toBeGreaterThanOrEqual(Math.min(shown.labelFull, 100));
            expect(shown.overControls).toBe(false);
            expect(shown.spill).toBeLessThanOrEqual(1);
            // #11414: a long name gives way, not the arrow after it
            expect(shown.chevron, "px of the name's arrow").toBeGreaterThanOrEqual(12.5);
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

  // #11450: Pulsatrix Light paints the header navy and its words light. The
  // Claude layout's bar is light, so those words were near white on near white.
  for (const layout of ["claude", "sagax", "grok", "dots"]) {
    for (const width of [390, 1440]) {
      for (const customize of [false, true]) {
        it(`reads on its bar in Pulsatrix Light: ${layout}, ${width}px${customize ? ", Customize" : ""}`, async () => {
          const page = await open(width, layout, "short", customize, "pulsatrix-light");
          try {
            const { ground, parts } = await page.evaluate(() => {
              const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
              /** The colour seen: every ground from the page up, then the ink over it. */
              const seen = (el: Element, ink: boolean) => {
                const under: string[] = [];
                for (let node: Element | null = el; node; node = node.parentElement) under.unshift(getComputedStyle(node).backgroundColor);
                ctx.clearRect(0, 0, 1, 1);
                for (const color of ink ? [...under, getComputedStyle(el).color] : under) { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); }
                const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
                return { r: r!, g: g!, b: b! };
              };
              const bar = document.querySelector("[data-chat-header-bar]")!;
              const drawn = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest("[data-ui-movable-hide], [data-owl], [data-mascot-fit]");
              const words = [...bar.querySelectorAll("*")].filter((el) => drawn(el) && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim()));
              const icons = [...bar.querySelectorAll("button > svg")].filter(drawn);
              return {
                ground: seen(bar, false),
                parts: [...words, ...icons].map((el) => ({ what: el.textContent!.trim() || el.closest("button")!.getAttribute("aria-label") || "icon", ink: seen(el, true), ground: seen(el, false) })),
              };
            });
            expect(parts.length).toBeGreaterThan(1);
            for (const part of parts) {
              expect.soft(contrastRatio(toHex(part.ink), toHex(part.ground)), part.what).toBeGreaterThanOrEqual(4.5);
            }
            // the other layouts keep the navy bar; in Customize a bar on several rows is on the page's ground
            if (layout === "claude") expect(ground.r).toBeGreaterThan(200);
            else if (!customize) expect(ground.r).toBeLessThan(60);
          } finally {
            await page.close();
          }
        }, 150_000);
      }
    }
  }
});
