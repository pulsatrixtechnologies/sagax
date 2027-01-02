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

  let layoutsUrl: string;

  beforeAll(async () => {
    gallery = await startGallery();
    browser = await chromium.launch({ headless: true, executablePath });
    // startGallery probes a different entry. Compile this graph before timing
    // the first reader, in a separate context with no shared page state.
    layoutsUrl = gallery.base.replace("record-window.html", "interface-layouts.html");
    const warm = await browser.newPage();
    try {
      await warm.goto(layoutsUrl, { timeout: 120_000 });
      await warm.locator("[data-transcript-viewport]").first().waitFor({ state: "attached" });
    } finally {
      await warm.close();
    }
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    gallery?.stop();
  });

  async function open(width: number, layout: string, motion: "reduce" | "no-preference", scene: Record<string, string> = {}): Promise<Page> {
    const page = await browser!.newPage({ viewport: { width, height: 900 }, reducedMotion: motion });
    page.setDefaultTimeout(15_000);
    const query = new URLSearchParams({ layout, lang: "en", page: "closed", thread: "long", ...scene });
    const url = `${layoutsUrl}?${query}`;
    const last = scene.pin === "far" || scene.pin === "outside" ? "a159" : "a11";
    const ready = page.locator(`[data-mid="${last}"] [data-chat-bubble]`);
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

  it("holds a scrolled reader still while search loads a page (#11721)", async () => {
    const page = await open(1280, "sagax", "reduce", { paging: "1" });
    try {
      const viewport = page.locator("[data-transcript-viewport]").first();
      await viewport.hover();
      await page.mouse.wheel(0, -250);
      await page.waitForTimeout(300);
      const row = page.locator('[data-mid="a11"] [data-chat-bubble]').first();
      const before = await row.evaluate(el => el.getBoundingClientRect().top);
      await page.evaluate(() => (window as unknown as { __loadOlder(): void }).__loadOlder());
      await page.getByText("Loading earlier messages…").first().waitFor({ state: "attached" });
      expect(await row.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(before, 0);
    } finally {
      await page.close();
    }
  }, 120_000);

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

  // The pinned message is several screens up: the thread cuts to a screen away from it at most.
  it.each([["no-preference", "glides"], ["reduce", "is there at once"]] as const)("motion %s: the message %s", async (motion) => {
    const page = await open(1440, "sagax", motion);
    try {
      await page.evaluate(() => {
        const seen: number[] = [];
        const blanks: number[] = [];
        Object.assign(window, { __seen: seen, __blanks: blanks });
        const pane = document.querySelector("[data-transcript-viewport]")!.getBoundingClientRect();
        const look = () => {
          const message = document.querySelector('[data-mid="a2"] [data-chat-bubble]');
          const top = message?.getBoundingClientRect().top;
          if (top !== undefined) seen.push(top);
          // from the cut to the end of the glide
          if (top !== undefined && Math.abs(top) < 1.5 * pane.height) blanks.push([...document.querySelectorAll('[data-transcript-viewport] [data-virtual-row="held"]')].filter((row) => {
            const box = row.getBoundingClientRect();
            return box.height > 0 && box.bottom > pane.top && box.top < pane.bottom;
          }).length);
          requestAnimationFrame(look);
        };
        look();
      });
      await page.locator('button[title="Jump to the pinned message"]').click();
      await landed(page, "a2");
      const { seen, blanks, pane } = await page.evaluate(() => ({
        blanks: (window as unknown as { __blanks: number[] }).__blanks,
        seen: (window as unknown as { __seen: number[] }).__seen,
        pane: document.querySelector("[data-transcript-viewport]")!.clientHeight,
      }));
      const end = seen.at(-1)!;
      const way = seen.filter((top, i) => i > 0 && Math.abs(top - seen[i - 1]!) > 1 && Math.abs(top - end) > 1 && Math.abs(top - end) <= pane);
      // A glide shows about twenty places on the way, fewer on a slow machine; without one the
      // rows drawn for the first time still move the message once or twice as they settle.
      if (motion === "reduce") expect(way.length).toBeLessThan(4);
      else {
        expect(way.length).toBeGreaterThanOrEqual(4);
        expect(Math.max(...blanks), "rows shown before they are drawn").toBe(0);
        expect([...way].sort((a, b) => a - b), "one way, never back").toEqual(way);
      }
    } finally {
      await page.close();
    }
  }, 150_000);

  // The pinned message is whole on screen near the end of the thread, which gets shorter for as
  // long as that row holds its estimate: a slow machine paints that, and the browser pulls the
  // thread back from an end that is no longer there.
  it.each([[4, "no-preference", "sagax"], [6, "no-preference", "sagax"], [1, "reduce", "sagax"], [4, "reduce", "claude"]] as const)(
    "a jump to a message in view never throws the thread aside (processor %i times slower, %s, %s)", async (rate, motion, layout) => {
    const page = await open(1440, layout, motion, { pin: "near" });
    try {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      await page.evaluate(() => {
        const places: [number, number][] = [];
        Object.assign(window, { __places: places });
        const message = () => document.querySelector('[data-mid="a11"] [data-chat-bubble]')!.getBoundingClientRect().top;
        // read just after each frame, where it was painted
        const painted = new MessageChannel();
        painted.port1.onmessage = () => places.push([Math.round(performance.now()), Math.round(message())]);
        const look = () => { painted.port2.postMessage(0); requestAnimationFrame(look); };
        look();
      });
      await page.waitForTimeout(300);
      const bar = page.locator('button[title="Jump to the pinned message"]');
      await bar.evaluate((button: HTMLElement) => {
        const places = (window as unknown as { __places: unknown[] }).__places;
        places.splice(0, places.length - 1); // where it is before the click
        button.click();
      });
      await page.waitForTimeout(1_500);
      const places = await page.evaluate(() => (window as unknown as { __places: [number, number][] }).__places);
      const tops = places.map(([, top]) => top);
      const [low, high] = [Math.min(tops[0]!, tops.at(-1)!) - 4, Math.max(tops[0]!, tops.at(-1)!) + 4];
      if (motion === "reduce") {
        // Every paint after the click must already show the final position.
        expect(tops.slice(1).filter(top => Math.abs(top - tops.at(-1)!) > 4)).toEqual([]);
      }
      expect(tops.length, "frames read").toBeGreaterThan(10);
      expect((await landed(page, "a11")).hidden, "px of the message out of view").toBe(0);
      expect(places.filter(([, top]) => top < low || top > high), `[ms, px] outside ${low} to ${high}`).toEqual([]);
    } finally {
      await page.close();
    }
  }, 150_000);

  it.each([["wheel", "far"], ["touchstart", "far"], ["keydown", "far"], ["wheel", "outside"]])(
    "keeps the original rows until a distant jump leaves (%s, %s, #11609)", async (gesture, pin) => {
    const page = await open(1440, "sagax", "no-preference", { pin });
    try {
      const frames = await page.evaluate(async ({ type, target }) => {
        const pane = document.querySelector("[data-transcript-viewport]")!;
        const visible = (id: string) => {
          const box = pane.querySelector(`[data-mid="${id}"] [data-chat-bubble]`)?.getBoundingClientRect();
          return !!box && box.bottom > pane.getBoundingClientRect().top && box.top < document.querySelector("[data-composer-box]")!.getBoundingClientRect().top;
        };
        const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const places: boolean[] = [visible("a159")];
        document.querySelector<HTMLElement>('button[title="Jump to the pinned message"]')!.click();
        for (let i = 0; i < 30; i++) {
          await frame();
          places.push(visible("a159") || visible(target));
          if (i === 0) pane.dispatchEvent(new Event(type, { bubbles: true }));
        }
        return places;
      }, { type: gesture, target: pin === "outside" ? "a80" : "a122" });
      expect(frames).not.toContain(false);
    } finally {
      await page.close();
    }
  }, 90_000);

  // Slowed down, the rows on the way take several frames to be drawn: the wheel turns in that wait.
  it("a wheel turned before the jump leaves keeps the reader there", async () => {
    const page = await open(1440, "sagax", "no-preference");
    try {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      const moved = await page.evaluate(async () => {
        const pane = document.querySelector("[data-transcript-viewport]")!;
        const before = pane.scrollTop;
        const frame = () => new Promise((done) => requestAnimationFrame(done));
        document.querySelector<HTMLElement>('button[title="Jump to the pinned message"]')!.click();
        // the flash marks the message as the jump begins
        while (!document.querySelector('[data-mid="a2"] .ring-2')) await frame();
        const waiting = pane.scrollTop === before;
        pane.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -120 }));
        await new Promise((done) => setTimeout(done, 1_500));
        return { waiting, by: Math.abs(pane.scrollTop - before) };
      });
      expect(moved.waiting, "the wheel came before the jump left").toBe(true);
      // the jump itself is some 3000 px; rows drawn above may still move the thread's numbers
      expect(moved.by).toBeLessThan(1_000);
    } finally {
      await page.close();
    }
  }, 150_000);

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
