// A routine card that is confirmed only once its whole request was on screen
// (src/lib/request-review.ts), in the thread and floating over the composer:
// its answers stay in reach while the request is open, Confirm comes with the
// last line in sight, and no line goes by unread however the person moves (the
// button, the wheel, the keys). Measured line by line against what covers the
// text, not against the app's own rule. happy-dom has no layout, so this is
// measured in a real browser, headless, on the gallery's real ChatView, in the
// four interface layouts, at desktop width and at a phone's.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME.
// Without one it is skipped with a notice; SAGAX_UI_E2E=1 makes the missing
// browser a failure.
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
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
if (!available && !required) console.log("skipping request-review ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

const CARD = "[data-approval-fallback]";
const THREAD = "[data-transcript-viewport] [data-inline-approval]";
/** The grok layout (#9890, D-20261221-158): in the thread a request is one row, and the sheet it opens has its words and its answers. */
const ROW = "[data-transcript-viewport] [data-approval-detail]";
const SHEET = "[data-approval-sheet]";
const inThread = (layout: string) => layout === "grok" ? SHEET : THREAD;
/** A request that waits in the thread: its card, or its row. */
const WAITING = `[data-proposal-body], ${ROW}`;

/** The card, by its layout alone: each written line of the request
 * and whether it stands whole between the top of the box that scrolls and the
 * top of the row of answers, with nothing over it; and each answer, and
 * whether a click on it lands. */
const read = (page: Page, where = CARD) => page.evaluate((selector) => {
  const card = document.querySelector(selector)!;
  const lands = (element: Element, x: number, y: number) => element.contains(document.elementFromPoint(x, y));
  const text = card.querySelector("[data-request-text]");
  let lines: boolean[] = [];
  if (text) {
    // in the thread the text scrolls in its own box, over the composer with its card
    let box = text;
    while (!/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement!;
    const top = Math.max(0, box.getBoundingClientRect().top);
    const bottom = Math.min(innerHeight, card.querySelector("[data-approval-buttons]")!.getBoundingClientRect().top);
    const range = document.createRange();
    range.selectNodeContents(text);
    const rows: DOMRect[] = [];
    for (const rect of [...range.getClientRects()].filter((each) => each.width > 2 && each.height > 8 && each.height < 32).sort((a, b) => a.top - b.top)) {
      const last = rows.at(-1);
      if (!last || rect.top >= last.top + 9) rows.push(rect);
      else if (rect.width > last.width) rows[rows.length - 1] = rect;
    }
    lines = rows.map((row) => row.top >= top - 0.6 && row.bottom <= bottom + 0.6
      && [row.left + 2, row.left + row.width / 2, row.right - 2].every((x) => lands(text, x, row.top + 3) && lands(text, x, row.bottom - 3)));
  }
  return {
    lines,
    answers: [...card.querySelectorAll<HTMLElement>("[data-decision]")].map((button) => {
      const { left, top, width, height } = button.getBoundingClientRect();
      const whole = [0.1, 0.5, 0.9].every((at) => lands(button, left + width / 2, top + height * at));
      return `${button.dataset.decision}${whole ? "" : " out of reach"}`;
    }),
  };
}, where);

suite("a request read over the composer", () => {
  let cacheDir = "";
  let server: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), "sagax-request-review-"));
    server = await createServer({ configFile: join(root, "vite.gallery.config.ts"), root, cacheDir, logLevel: "error", server: { host: "127.0.0.1", port: 0, strictPort: false } });
    await server.listen();
    base = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}/src/gallery/interface-layouts.html`;
    browser = await chromium.launch({ headless: true, executablePath });
  }, 240_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
    if (cacheDir) await removeTempDir(cacheDir);
  });

  const open = async (layout: string, width: number, height: number, steps: "short" | "long" | number = "long", textSize?: string, where = CARD, hasTouch = false) => {
    const page = await browser!.newPage({ viewport: { width, height }, hasTouch });
    await page.goto(`${base}?layout=${layout}&lang=en&skin=daylight&card=routine&routine=${steps}&reply=long`, { timeout: 120_000 });
    await page.locator(WAITING).first().waitFor({ timeout: 90_000 });
    await page.evaluate(() => document.fonts.ready);
    // scrolled away from the card, the floating copy takes it
    const pane = (await page.locator("[data-transcript-viewport]").first().boundingBox())!;
    await page.mouse.move(pane.x + pane.width / 2, pane.y + 60);
    if (where === CARD) await expect.poll(async () => {
      if (await page.locator(CARD).count()) return true;
      await page.mouse.wheel(0, -120);
      return false;
    }, { timeout: 15_000, interval: 200 }).toBe(true);
    // a conversation that just opened settles at its end first
    else await page.waitForFunction(() => {
      const pane = document.querySelector<HTMLElement & { restedAt?: number }>("[data-transcript-viewport]")!;
      if (pane.scrollHeight - pane.scrollTop - pane.clientHeight > 1) pane.restedAt = undefined;
      else pane.restedAt ??= performance.now();
      return pane.restedAt !== undefined && performance.now() - pane.restedAt > 600;
    });
    if (where === SHEET) await page.locator(ROW).click();
    await page.locator(`${where} [data-decision=review]`).click();
    await page.locator(`${where} [data-request-text]`).waitFor();
    // chosen while the request is open: laid out again, it is read again from its first line
    if (textSize) {
      await page.evaluate((chosen) => { document.documentElement.dataset.textSize = chosen; }, textSize);
      await page.waitForTimeout(500);
    }
    // the card and the "Go to latest" pill take their place
    await page.waitForTimeout(250);
    // in a low window the foot of the sheet is a scroll away
    if (where === SHEET) await page.locator(SHEET).evaluate((sheet) => { const box = sheet.firstElementChild!; box.scrollTop = box.scrollHeight; });
    // on a busy machine the thread may still be on its way to its end, or have handed
    // the card to its other copy meanwhile: the person comes back to it, then reads
    if (where === THREAD) await expect.poll(async () => {
      const review = page.locator(`${where} [data-decision=review]`);
      if (!await page.locator(`${where} [data-request-text]`).count() && await review.isVisible()) await review.click({ timeout: 2_000 }).catch(() => {});
      await page.locator("[data-transcript-viewport]").first().evaluate((pane) => { pane.scrollTop = pane.scrollHeight; });
      await page.waitForTimeout(250);
      const now = await read(page, where);
      return [now.lines.length > 0, ...now.answers];
    }, { timeout: 20_000 }).toEqual([true, "deny", expect.stringMatching(/^review$|^allow$/)]);
    return page;
  };

  /** Moves the open request on until Confirm: no line may go by unread, no
   * answer out of reach, and Confirm comes with the last line, not before.
   * Answers how many moves it took. */
  const readThrough = async (page: Page, move: () => Promise<unknown>, most: number, where = CARD) => {
    const unread = new Set<number>();
    let now = await read(page, where);
    now.lines.forEach((_, line) => unread.add(line));
    const look = () => now.lines.forEach((whole, line) => whole && unread.delete(line));
    look();
    let moves = 0;
    while (!now.answers.includes("allow")) {
      expect(now.answers).toEqual(["deny", "review"]);
      expect(moves, "moves").toBeLessThan(most);
      await move();
      moves += 1;
      await page.waitForTimeout(60);
      now = await read(page, where);
      look();
    }
    expect([...unread], "lines Confirm came before").toEqual([]);
    expect(now.lines.at(-1), "the last line").toBe(true);
    expect(now.answers).toEqual(["deny", "allow"]);
    return moves;
  };

  const layouts = ["sagax", "grok", "claude", "dots"];
  const answers = (page: Page) => page.evaluate(() => (window as { __answers?: { behavior: string }[] }).__answers ?? []);

  it("a burst of clicks in one place cannot turn reading into consent (#11721)", async () => {
    const page = await open("sagax", 390, 600);
    try {
      const button = page.locator(`${CARD} [data-decision=review]`);
      const box = (await button.boundingBox())!;
      for (let i = 0; i < 14; i++) {
        await page.mouse.click(box.x + box.width - 16, box.y + box.height / 2);
        await page.waitForTimeout(80);
      }
      expect(await answers(page)).toEqual([]);
      const allow = page.locator(`${CARD} [data-decision=allow]`);
      await allow.waitFor({ timeout: 3000 });
      await page.waitForTimeout(550);
      await allow.click();
      await expect.poll(() => answers(page)).toMatchObject([{ behavior: "allow" }]);
    } finally {
      await page.close();
    }
  }, 120_000);

  for (const layout of layouts) {
    for (const where of [CARD, inThread(layout)]) {
      it(`held Enter never confirms, separate presses still work (#11721) ${layout} ${where}`, async () => {
        const page = await open(layout, 390, 600, "long", undefined, where);
        try {
          const review = page.locator(`${where} [data-decision=review]`);
          await review.focus();
          for (let n = 0; n < 12; n++) {
            await page.keyboard.down("Enter");
            await page.waitForTimeout(90);
          }
          await page.keyboard.up("Enter");
          expect(await answers(page)).toEqual([]);
          // The same focused button changes from Continue to Confirm between
          // frames. Separate presses must send exactly one decision.
          for (let n = 0; n < 12 && !(await answers(page)).length; n++) {
            await page.keyboard.press("Enter");
            await page.waitForTimeout(160);
          }
          await expect.poll(() => answers(page)).toMatchObject([{ behavior: "allow" }]);
        } finally {
          await page.close();
        }
      }, 120_000);
    }
  }

  // [width, height, presses at most for a long request (24 steps)]
  for (const [width, height, most] of [[1280, 800, 3], [390, 844, 5], [390, 600, 6], [1280, 480, 4], [390, 480, 10]] as const) {
    for (const layout of layouts) {
      it(`${layout} at ${width} by ${height}: every line is read before Confirm, a screen at a time`, async () => {
        const page = await open(layout, width, height);
        try {
          await readThrough(page, () => page.locator(`${CARD} [data-decision=review]`).click(), most + 1);
        } finally {
          await page.close();
        }
      }, 240_000);
    }
  }

  // 36: a phone's card lists its answers one per row (#10228), which leaves the text less of each screen
  for (const [layout, width, height, steps, most] of [["sagax", 1280, 800, 160, 12], ["claude", 390, 600, 160, 36], ["dots", 390, 600, "short", 1]] as const) {
    it(`${layout} at ${width} by ${height}, ${steps} steps`, async () => {
      const page = await open(layout, width, height, steps);
      try {
        await readThrough(page, () => page.locator(`${CARD} [data-decision=review]`).click(), most + 1);
      } finally {
        await page.close();
      }
    }, 240_000);
  }

  // the browser's own "Text size" scales the page (styles.css): a press still moves by what is in sight
  for (const [layout, width, height, size] of [["sagax", 1280, 800, "xlarge"], ["grok", 390, 844, "xlarge"], ["dots", 900, 900, "large"], ["claude", 390, 600, "large"]] as const) {
    it(`${layout} at ${width} by ${height}, ${size} text: every line is read before Confirm`, async () => {
      const page = await open(layout, width, height, 60, size);
      try {
        await readThrough(page, () => page.locator(`${CARD} [data-decision=review]`).click(), 16);
      } finally {
        await page.close();
      }
    }, 240_000);
  }

  it("the wheel, by small steps: Confirm waits for the last line", async () => {
    for (const [layout, width, height] of [["sagax", 1280, 800], ["claude", 390, 600], ["dots", 390, 600]] as const) {
      const page = await open(layout, width, height);
      try {
        const answers = (await page.locator(`${CARD} [data-approval-buttons]`).boundingBox())!;
        await page.mouse.move(answers.x + 40, answers.y - 40);
        await readThrough(page, () => page.mouse.wheel(0, 8), 400);
      } finally {
        await page.close();
      }
    }
  }, 240_000);

  it("the keyboard alone: the arrows, Page Down, Space, or Enter on Continue", async () => {
    for (const key of ["ArrowDown", "PageDown", "Space", "Enter"]) {
      const page = await open("claude", 390, 600);
      try {
        await page.locator(key === "Enter" ? `${CARD} [data-decision=review]` : `${CARD} [data-request-text]`).focus();
        await page.waitForTimeout(200);
        await readThrough(page, async () => {
          await page.keyboard.press(key);
          if (key === "ArrowDown") await page.waitForTimeout(80);
        }, 80);
        if (key === "Enter") continue;
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        expect(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.decision), key).toBe("allow");
      } finally {
        await page.close();
      }
    }
  }, 240_000);

  for (const [width, height, most] of [[390, 600, 6], [390, 480, 8], [500, 400, 8]] as const) {
    for (const layout of layouts) {
      it(`${layout} in the thread at ${width} by ${height}: every line is read before Confirm, the first ones too`, async () => {
        const where = inThread(layout);
        const page = await open(layout, width, height, "long", undefined, where);
        try {
          // the first line and the answers are in sight together as the request opens
          const opened = await read(page, where);
          expect([opened.lines[0], ...opened.answers]).toEqual([true, "deny", expect.stringMatching(/^review/)]);
          await readThrough(page, () => page.locator(`${where} [data-decision=review]`).click(), most + 1, where);
        } finally {
          await page.close();
        }
      }, 240_000);
    }
  }

  it("a jump to the end is not a read: Continue goes back to the first line that went by", async () => {
    for (const [layout, where, width, height] of [["sagax", THREAD, 1280, 800], ["dots", THREAD, 500, 400], ["grok", CARD, 390, 600], ["claude", CARD, 390, 480]] as const) {
      const page = await open(layout, width, height, "long", undefined, where);
      try {
        let jumped = false;
        await readThrough(page, async () => {
          if (jumped) return page.locator(`${where} [data-decision=review]`).click();
          jumped = true;
          // at once, as a drag of the scrollbar: an animated scroll does show the lines it goes by
          await page.locator(`${where} [data-request-text]`).evaluate((text) => {
            let box: HTMLElement = text as HTMLElement;
            while (!/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement!;
            box.scrollTop = box.scrollHeight;
          });
        }, 14, where);
      } finally {
        await page.close();
      }
    }
  }, 240_000);

  // the whole request comes in sight with no scroll and no press: Confirm is there by itself
  const field = (page: Page) => page.locator("[data-composer-dock] textarea, [data-composer-dock] [contenteditable=true]").first();
  const drafted = async (page: Page, lines: number) => {
    await field(page).fill(Array.from({ length: lines }, (_, line) => `draft line ${line}`).join("\n"));
    await page.waitForTimeout(400);
  };
  const triggers: [string, string, number, number, number, (page: Page) => Promise<unknown>, (page: Page) => Promise<unknown>][] = [
    ["a draft is erased", "grok", 1280, 720, 4, (page) => drafted(page, 10), (page) => field(page).fill("")],
    ["a draft is erased", "sagax", 900, 700, 3, (page) => drafted(page, 6), (page) => field(page).fill("")],
    ["the window grows", "claude", 1280, 800, 6, (page) => page.setViewportSize({ width: 1280, height: 480 }), (page) => page.setViewportSize({ width: 1280, height: 800 })],
    ["the keyboard goes", "dots", 390, 844, 6, (page) => page.setViewportSize({ width: 390, height: 400 }), (page) => page.setViewportSize({ width: 390, height: 844 })],
    ["the text gets smaller", "grok", 1280, 720, 4, (page) => page.evaluate(() => { document.documentElement.dataset.textSize = "xlarge"; }), (page) => page.evaluate(() => { document.documentElement.dataset.textSize = "default"; })],
    ["what lay over it leaves", "claude", 1280, 800, 3, (page) => page.evaluate(() => {
      const over = document.createElement("div");
      over.id = "over";
      over.style.cssText = "position:fixed;inset:0 0 calc(100% - 420px) 0;background:#fc0;z-index:99999";
      document.body.append(over);
    }), (page) => page.evaluate(() => document.getElementById("over")!.remove())],
  ];
  for (const [what, layout, width, height, steps, hide, reveal] of triggers) {
    it(`${layout} at ${width} by ${height}, ${steps} steps: once ${what} and the whole request is in sight, Confirm is there`, async () => {
      const page = await open(layout, width, height, steps);
      try {
        // opened again where only a part of it is in sight
        await page.locator(`${CARD} [data-proposal-details] button`).first().click();
        await hide(page);
        await page.waitForTimeout(300);
        await page.locator(`${CARD} [data-decision=review]`).dispatchEvent("click");
        await page.waitForTimeout(500);
        const before = await read(page);
        expect(before.lines).toContain(false);
        expect(before.answers.map((each) => each.split(" ")[0])).toEqual(["deny", "review"]);
        await reveal(page);
        await expect.poll(async () => (await read(page)).lines.every(Boolean), { timeout: 5_000 }).toBe(true);
        await expect.poll(async () => (await read(page)).answers, { timeout: 2_000 }).toEqual(["deny", "allow"]);
      } finally {
        await page.close();
      }
    }, 240_000);
  }

  // chosen before the request opens: its title takes a line more, on the copy that has the skip button only
  for (const [layout, width, height] of [["grok", 390, 844], ["claude", 390, 844], ["sagax", 1440, 900], ["dots", 390, 844]] as const) {
    it(`${layout} in the thread at ${width} by ${height}, the largest text: the request stays in one copy and is read in a few presses`, async () => {
      const where = inThread(layout);
      for (let again = 0; again < 3; again += 1) {
        const page = await browser!.newPage({ viewport: { width, height } });
        try {
          await page.goto(`${base}?layout=${layout}&lang=en&skin=daylight&card=routine&routine=24&reply=long`, { timeout: 120_000 });
          await page.locator(WAITING).first().waitFor({ timeout: 90_000 });
          await page.evaluate(() => document.fonts.ready);
          await page.evaluate(() => { document.documentElement.dataset.textSize = "xlarge"; });
          await page.waitForTimeout(1_000);
          if (where === SHEET) await page.locator(ROW).click();
          await page.locator(`${where} [data-decision=review]`).click();
          // a busy machine settles the copies later than any fixed wait: rest
          // until the copy is the same for a while, then count (#10160)
          let same = 0;
          let held = -1;
          for (let poll = 0; poll < 300 && same < 25; poll += 1) {
            const now = await page.locator(CARD).count();
            same = now === held ? same + 1 : 0;
            held = now;
            await page.waitForTimeout(20);
          }
          const changes = await page.evaluate((card) => new Promise<number>((done) => {
            let left = 120;
            let changed = 0;
            let was = document.querySelectorAll(card).length;
            const look = () => {
              const now = document.querySelectorAll(card).length;
              if (now !== was) changed += 1;
              was = now;
              left -= 1;
              if (left) requestAnimationFrame(look);
              else done(changed);
            };
            requestAnimationFrame(look);
          }), CARD);
          expect(changes, "changes of copy in 120 frames").toBe(0);
          expect(await page.locator(CARD).count()).toBe(0);
          await readThrough(page, () => page.locator(`${where} [data-decision=review]`).click(), 9, where);
        } finally {
          await page.close();
        }
      }
    }, 240_000);
  }

  it("in the thread of a pane that leaves two lines to a request, the copy over the composer takes it: a few presses, not one for each line", async () => {
    for (const layout of ["sagax", "claude"]) {
      const page = await browser!.newPage({ viewport: { width: 600, height: 455 } });
      try {
        // the window must be one where the thread's own copy still has the card,
        // so the request opens there and the rule below 80 px is what hands it over:
        // a load settles the card one way or the other, and only some loads leave it
        // in the thread, so a load is taken again until it does
        let inThread = false;
        for (let load = 0; load < 6 && !inThread; load += 1) {
          await page.goto(`${base}?layout=${layout}&lang=en&skin=daylight&card=routine&routine=24&reply=long`, { timeout: 120_000 });
          await page.locator(WAITING).first().waitFor({ timeout: 90_000 });
          await page.evaluate(() => document.fonts.ready);
          await page.evaluate(() => { document.documentElement.dataset.textSize = "xlarge"; });
          await page.waitForTimeout(1_500);
          inThread = await page.locator(CARD).count() === 0;
        }
        expect(inThread, "no load left the card in the thread").toBe(true);
        await page.locator(`${THREAD} [data-decision=review]:visible`).first().click();
        await page.locator(`${CARD} [data-request-text]`).waitFor();
        await page.waitForTimeout(300);
        expect(await page.evaluate((card) => Boolean(document.activeElement?.closest(`${card} [data-decision=review]`)), CARD), "the keyboard comes with it").toBe(true);
        await readThrough(page, () => page.locator(`${CARD} [data-decision=review]`).click(), 8);
      } finally {
        await page.close();
      }
    }
  }, 240_000);

  it("sheet touch: Skip differs from Close and a moving burst never confirms", async () => {
    const page = await open("grok", 390, 600, "long", undefined, SHEET, true);
    try {
      const skip = page.locator(`${SHEET} [data-card-skip]`);
      const target = await skip.boundingBox();
      expect.soft(target?.width).toBeGreaterThanOrEqual(44);
      expect.soft(target?.height).toBeGreaterThanOrEqual(44);
      expect.soft(await skip.getAttribute("aria-label")).toBe("Skip this without answering");
      expect.soft(await skip.locator(".lucide-skip-forward").count()).toBe(1);
      const press = async (decision: string, offset: number) => {
        const button = page.locator(`${SHEET} [data-decision=${decision}]`);
        const box = (await button.boundingBox())!;
        await page.touchscreen.tap(box.x + box.width / 2 + offset, box.y + box.height / 2);
      };
      const moves = await readThrough(page, () => press("review", -12), 30, SHEET);
      expect(moves).toBeGreaterThan(0);
      await press("allow", 12);
      await page.waitForTimeout(600);
      expect(await answers(page)).toHaveLength(0);
      await press("allow", 0);
      await expect.poll(async () => (await answers(page)).length).toBe(1);
    } finally {
      await page.close();
    }
  }, 120_000);

  it("grok in a pane that leaves two lines to a request: the row's sheet takes it, and it is read in a few presses", async () => {
    const page = await open("grok", 600, 455, 24, "xlarge", SHEET);
    try {
      expect(await page.locator(CARD).count(), "no second copy over the composer").toBe(0);
      await readThrough(page, () => page.locator(`${SHEET} [data-decision=review]`).click(), 8, SHEET);
    } finally {
      await page.close();
    }
  }, 240_000);

  it("a question that waits beside the card gives way first: the card keeps its height", async () => {
    const page = await open("claude", 390, 844);
    try {
      // the card without the clearance it takes over the row behind it
      const height = async () => (await page.locator(`${CARD} [data-approval-surface-body]`).boundingBox())!.height;
      const alone = await height();
      // the question sheet is a section of the same strip (QuestionSheet.tsx)
      await page.evaluate(() => {
        const question = document.createElement("section");
        question.style.cssText = "height:300px;overflow:auto";
        document.querySelector("[data-composer-waiting-overlay]")!.append(question);
      });
      await page.waitForTimeout(250);
      expect(await page.locator("[data-composer-waiting-overlay] > section").evaluate((question) => question.getBoundingClientRect().height)).toBeLessThan(150);
      expect(await height()).toBeGreaterThan(alone * 0.9);
      expect((await read(page)).answers).toEqual(["deny", "review"]);
    } finally {
      await page.close();
    }
  }, 240_000);

  it("in a low window the card stands over the composer only while the request is open", async () => {
    const page = await open("claude", 390, 480);
    try {
      // it begins at the request, not at the card's own heading
      expect((await read(page)).lines.slice(0, 4)).toEqual([true, true, true, true]);
      const covers = () => page.locator("[data-approval-covers-composer]").count();
      expect(await covers()).toBe(1);
      expect(await page.locator("[data-jump-pill]").evaluateAll((pills) => pills.every((pill) => getComputedStyle(pill).visibility === "hidden"))).toBe(true);
      await page.locator(`${CARD} [data-proposal-details] button`).first().click();
      await page.locator(`${CARD} [data-request-text]`).waitFor({ state: "detached" });
      await expect.poll(covers).toBe(0);
      const field = (await page.locator("[data-composer-dock] textarea").first().boundingBox())!;
      const card = (await page.locator(CARD).boundingBox())!;
      expect(card.y + card.height).toBeLessThanOrEqual(field.y + 1);
    } finally {
      await page.close();
    }
  }, 240_000);
});
