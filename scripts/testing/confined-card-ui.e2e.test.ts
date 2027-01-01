// The card of a message an email's turn asks to send (#10796), in a real
// browser on the gallery's real ChatView: the keyboard stays in the card once
// its message is open, and a low window shows who it goes to and what it says
// before its answers. happy-dom has no layout, so this is measured headless.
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
if (!available && !required) console.log("skipping confined-card ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

const FLOAT = "[data-approval-fallback]";
const THREAD = "[data-transcript-viewport] [data-inline-approval]";
/** The grok layout (#9890, D-20261221-158): in the thread the card is one row that opens a sheet with its words and its answers. */
const ROW = "[data-transcript-viewport] [data-approval-detail]";
const SHEET = "[data-approval-sheet]";

/** Where the keyboard is, and whether its control is under nothing. */
const focus = (page: Page, where = THREAD) => page.evaluate((thread) => {
  const active = document.activeElement!;
  const { left, top, width, height } = active.getBoundingClientRect();
  return {
    inCard: Boolean(active.closest(thread)),
    seen: active.contains(document.elementFromPoint(left + width / 2, top + height / 2)),
  };
}, where);

/** Whether a line of the floating card can be read where it stands. */
const reads = (page: Page, selector: string) => page.evaluate((what) => {
  const element = document.querySelector(what);
  if (!element) return false;
  const range = document.createRange();
  range.selectNodeContents(element);
  return [...range.getClientRects()].filter(({ width, height }) => width > 2 && height > 4)
    .every(({ left, top, height }) => [3, height - 3].every((y) => element.contains(document.elementFromPoint(left + 2, top + y))));
}, `${FLOAT} ${selector}`);

suite("the card of a message an email's turn asks to send", () => {
  let cacheDir = "";
  let server: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), "sagax-confined-card-"));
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

  const open = async (layout: string, width: number, height: number, card = "person-message", lang = "en") => {
    const page = await browser!.newPage({ viewport: { width, height } });
    await page.goto(`${base}?layout=${layout}&lang=${lang}&skin=daylight&card=${card}&name=${card.endsWith("names") ? "long" : "medium"}&page=closed`, { timeout: 120_000 });
    await page.locator("[data-inline-approval]").first().waitFor({ state: "attached", timeout: 90_000 });
    await page.evaluate(() => document.fonts.ready);
    // a conversation that just opened settles at its end first
    await page.waitForFunction(() => {
      const pane = document.querySelector<HTMLElement & { restedAt?: number }>("[data-transcript-viewport]")!;
      if (pane.scrollHeight - pane.scrollTop - pane.clientHeight > 1) pane.restedAt = undefined;
      else pane.restedAt ??= performance.now();
      return pane.restedAt !== undefined && performance.now() - pane.restedAt > 600;
    });
    return page;
  };
  const away = async (page: Page) => {
    const pane = (await page.locator("[data-transcript-viewport]").first().boundingBox())!;
    await page.mouse.move(pane.x + pane.width / 2, pane.y + 75);
    await expect.poll(async () => {
      if (await page.locator(FLOAT).count()) return true;
      await page.mouse.wheel(0, -150);
      return false;
    }, { timeout: 15_000, interval: 200 }).toBe(true);
  };

  it.each([
    ["sagax", 1440, 900], ["sagax", 768, 900], ["sagax", 390, 844],
    ["claude", 1440, 900], ["dots", 1440, 900],
  ])("keeps the keyboard in the card from its open message to its answers: %s %ix%i", async (layout, width, height) => {
    const page = await open(layout, width, height);
    try {
      await page.locator(`${THREAD} [data-expandable-toggle]`).focus();
      await page.keyboard.press("Enter");
      const answers = await page.locator(`${THREAD} [data-approval-buttons] button`).count();
      for (let press = 0; ; press += 1) {
        await page.waitForTimeout(150);
        expect(await focus(page), `after ${press} Tab`).toEqual({ inCard: true, seen: true });
        if (await page.evaluate(() => document.activeElement!.matches("[data-decision=allow]"))) break;
        expect(press).toBeLessThan(answers + 6);
        await page.keyboard.press("Tab");
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      expect(await focus(page)).toEqual({ inCard: true, seen: true });
      // gone from the window, the card hands the keyboard to its floating copy
      await away(page);
      await expect.poll(() => page.evaluate((float) => Boolean(document.activeElement?.closest(float)), FLOAT)).toBe(true);
    } finally {
      await page.close();
    }
  }, 120_000);

  it("keeps the sheet skip control compact on a phone (#11721)", async () => {
    const page = await open("grok", 390, 844);
    try {
      await page.locator(ROW).click();
      const skip = page.locator(SHEET).getByRole("button", { name: "Skip this without answering" });
      await skip.waitFor();
      expect((await skip.boundingBox())!.width).toBeLessThanOrEqual(48);
    } finally {
      await page.close();
    }
  }, 120_000);

  it.each([[1440, 900], [390, 844]])("keeps the keyboard in the sheet of the row, from its message to its answers, and gives it back: grok %ix%i", async (width, height) => {
    const page = await open("grok", width, height);
    try {
      await page.locator(ROW).focus();
      await page.keyboard.press("Enter");
      await page.locator(`${SHEET} [data-expandable-toggle]`).focus();
      await page.keyboard.press("Enter");
      const answers = await page.locator(`${SHEET} [data-approval-buttons] button`).count();
      for (let press = 0; ; press += 1) {
        await page.waitForTimeout(150);
        expect(await focus(page, SHEET), `after ${press} Tab`).toEqual({ inCard: true, seen: true });
        if (await page.evaluate(() => document.activeElement!.matches("[data-decision=allow]"))) break;
        expect(press).toBeLessThan(answers + 6);
        await page.keyboard.press("Tab");
      }
      // Escape closes the sheet: the keyboard is back on the row, which still waits
      await page.keyboard.press("Escape");
      await page.locator(SHEET).waitFor({ state: "detached" });
      expect(await focus(page)).toEqual({ inCard: true, seen: true });
      expect(await page.evaluate((row) => document.activeElement === document.querySelector(row), ROW)).toBe(true);
      // gone from the window, the row hands the keyboard to its floating copy
      await away(page);
      await expect.poll(() => page.evaluate((float) => Boolean(document.activeElement?.closest(float)), FLOAT)).toBe(true);
    } finally {
      await page.close();
    }
  }, 120_000);

  it.each([
    ["sagax", 390, 600], ["sagax", 390, 667], ["sagax", 390, 700], ["sagax", 768, 600], ["sagax", 1440, 500],
    ["claude", 390, 600], ["dots", 390, 600], ["grok", 390, 600],
  ])("says who and what before its answers in a low window: %s %ix%i", async (layout, width, height) => {
    const page = await open(layout, width, height);
    try {
      await away(page);
      // the compact line opens into the card
      const fold = page.locator(`${FLOAT} [data-approval-line-fold]`);
      if (await fold.count()) await fold.click();
      await page.waitForTimeout(300);
      expect(await page.locator(`${FLOAT} [data-approval-summary]`).textContent()).toContain("Ada Berger");
      expect(await reads(page, "[data-approval-summary]"), "the recipient, the message and its control").toBe(true);
      // the keyboard brings each answer whole into view
      const answers = page.locator(`${FLOAT} [data-approval-buttons] button`);
      await page.locator(`${FLOAT} [data-technical-details] button`).focus();
      for (let index = 0; index < await answers.count(); index += 1) {
        await page.keyboard.press("Tab");
        await page.waitForTimeout(100);
        expect(await answers.nth(index).evaluate((button) => {
          const { left, top, width, height } = button.getBoundingClientRect();
          return document.activeElement === button && [0.1, 0.9].every((at) => button.contains(document.elementFromPoint(left + width / 2, top + height * at)));
        }), `answer ${index + 1}`).toBe(true);
      }
      // and the wheel, once the keyboard left them
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      await page.locator(`${FLOAT} [data-approval-summary]`).hover();
      await page.mouse.wheel(0, 2000);
      await page.waitForTimeout(300);
      expect(await reads(page, "[data-decision=allow]")).toBe(true);
    } finally {
      await page.close();
    }
  }, 120_000);

  /** What of the floating card is cut at its edges: a control, a line of what
   * it asks, and whether each decision can be pressed where it stands. */
  const foot = (page: Page) => page.evaluate((float) => {
    const card = document.querySelector<HTMLElement>(float)!;
    const view = card.querySelector("[data-approval-scroller]")!.getBoundingClientRect();
    const answers = card.querySelector<HTMLElement>("[data-approval-buttons]")!;
    const whole = (element: Element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return top >= view.top && top + height <= view.bottom + 1 && [2, height - 2].every((y) => element.contains(document.elementFromPoint(left + width / 2, top + y)));
    };
    const edge = answers.getBoundingClientRect().top;
    const cut = [...card.querySelectorAll("[data-approval-title], [data-approval-summary]")].flatMap((part) => {
      const lines: DOMRect[] = [];
      const words = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
      while (words.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(words.currentNode);
        lines.push(...range.getClientRects());
      }
      return lines.filter(({ top, bottom }) => top < edge - 1 && bottom > edge + 1);
    });
    const toggle = card.querySelector("[data-expandable-toggle]");
    const more = card.querySelector("[data-approval-more] button");
    return {
      deny: whole(answers.querySelector("[data-decision=deny]")!), allow: whole(answers.querySelector("[data-decision=allow]")!),
      hidden: [...answers.querySelectorAll("button")].filter((button) => !whole(button)).length > 0,
      more: Boolean(more && whole(more)), cut: cut.length, toggle: toggle ? whole(toggle) : undefined,
    };
  }, FLOAT);

  it.each([
    ["page-source", "fr", 390, 600], ["page-source", "en", 390, 600], ["page-source", "fr", 390, 667],
    ["person-message", "fr", 390, 600], ["person-message", "en", 390, 600], ["person-message", "fr", 390, 667],
    ["person-message-names", "fr", 390, 844], ["person-message-names", "en", 390, 844], ["person-message-names", "fr", 390, 767], ["person-message-names", "fr", 390, 667],
  ])("keeps Deny and Allow once in reach, says when more waits below, and cuts no line: %s %s %ix%i", async (card, lang, width, height) => {
    const page = await open("sagax", width, height, card, lang);
    try {
      await away(page);
      await page.waitForTimeout(400);
      const at = await foot(page);
      expect(at).toMatchObject({ deny: true, allow: true, cut: 0 });
      expect(at.more, "says it exactly when an answer is not whole").toBe(at.hidden);
      if (card === "person-message" || height > 700) expect(at.toggle, "the way to read the message").toBe(true);
      if (!at.more) return;
      await page.locator(`${FLOAT} [data-approval-more] button`).click();
      await expect.poll(async () => { const { hidden, more } = await foot(page); return { hidden, more }; }).toEqual({ hidden: false, more: false });
    } finally {
      await page.close();
    }
  }, 120_000);
});
