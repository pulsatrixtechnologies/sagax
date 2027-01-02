// A card whose yes covers its words (shared/wire.ts `wholeText`): the answer
// says the words were shown (`shown`) only once every line of them was on
// screen (src/lib/request-review.ts). A text longer than what is in view,
// answered with no scroll, is never said shown whole; read to its end, it is.
// Measured line by line against what covers the text, not against the app's
// own rule. happy-dom has no layout, so this is measured in a real browser,
// headless, on the gallery's real ChatView: a routine's card and the card of
// what a bot would do in the person's name, over the composer (the card, and
// the one line of the grok layout) and in the thread.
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
if (!available && !required) console.log("skipping approval-shown ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

const CARD = "[data-approval-fallback]";
/** The grok layout (#9890, D-20261221-158): in the thread the card is one row that opens a sheet with its words and its answers. */
const ROW = "[data-transcript-viewport] [data-approval-detail]";
const SHEET = "[data-approval-sheet]";
/** What has the words and the answers of a card of the thread, opened where it is a row. */
const inThread = async (page: Page, layout: string) => {
  if (layout !== "grok") return "[data-inline-approval]";
  await page.locator(ROW).click();
  await page.locator(SHEET).waitFor();
  await page.waitForTimeout(600);
  return SHEET;
};
/** Where a card writes the words its yes covers: a proposal's open text, the line's own box, the card's line. */
const WORDS = ["[data-proposal-details='open'] pre", "[data-approval-line-content] [data-approval-summary]", "[data-approval-line]"];

/** Each copy of the card that draws the whole text, by its layout alone: each
 * written line of it and whether it stands whole on screen with nothing over
 * it; and whether a click on its Confirm lands. */
const read = (page: Page) => page.evaluate((words) => {
  const lands = (element: Element, x: number, y: number) => element.contains(document.elementFromPoint(x, y));
  return [...document.querySelectorAll<HTMLElement>("[data-inline-approval], [data-approval-sheet]")].flatMap((card) => {
    const text = words.map((selector) => card.querySelector(selector)).find(Boolean);
    if (!text) return [];
    const range = document.createRange();
    range.selectNodeContents(text);
    const rows: DOMRect[] = [];
    for (const rect of [...range.getClientRects()].filter((each) => each.width > 2 && each.height > 8 && each.height < 32).sort((a, b) => a.top - b.top)) {
      const last = rows.at(-1);
      if (!last || rect.top >= last.top + 9) rows.push(rect);
      else if (rect.width > last.width) rows[rows.length - 1] = rect;
    }
    const allow = card.querySelector<HTMLElement>("[data-decision=allow]");
    const at = allow?.getBoundingClientRect();
    return [{
      floating: Boolean(card.closest("[data-approval-fallback]")),
      lines: rows.map((row) => row.top >= -0.6 && row.bottom <= innerHeight + 0.6
        && [row.left + 2, row.left + row.width / 2, row.right - 2].every((x) => lands(text, x, row.top + 3) && lands(text, x, row.bottom - 3))),
      allow: Boolean(allow && at && at.height > 0 && lands(allow, at.left + at.width / 2, at.top + at.height / 2)),
      length: text.textContent!.length,
    }];
  });
}, WORDS);
/** The lines in the window that say "Always allow" will keep no rule, and whether a click on their card's answers lands. */
const warned = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-keeps-no-rule]")]
  .filter((line) => getComputedStyle(line).visibility !== "hidden").map((line) => {
    const inView = (element: Element) => { const box = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)); };
    return { line: inView(line), answers: [...line.closest("[data-approval-actions]")!.querySelectorAll("button")].map(inView) };
  }));
const answers = (page: Page) => page.evaluate(() => (window as { __answers?: Array<{ behavior: string; shown?: number; rule?: string }> }).__answers ?? []);
/** The card's whole text, as the server counts it. */
const whole = async (page: Page) => (await read(page))[0]!.length;
/** Presses Confirm on the copy that holds the answers. */
const confirm = async (page: Page) => {
  const copies = await read(page);
  const floating = copies.find((copy) => copy.allow)?.floating;
  expect(floating, "a Confirm in reach").not.toBeUndefined();
  await page.locator(`${floating ? CARD : `[data-inline-approval]:not(${CARD} *)`} [data-decision=allow]`).click();
  // an answer that comes as a line comes in sight leaves two frames later
  await expect.poll(async () => (await answers(page)).length, { timeout: 5_000, interval: 50 }).toBeGreaterThan(0);
  const said = await answers(page);
  expect(said).toHaveLength(1);
  return said[0]!;
};

suite("a card whose yes covers its words", () => {
  let cacheDir = "";
  let server: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), "sagax-approval-shown-"));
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

  const open = async (layout: string, width: number, height: number, steps: "short" | number, over: boolean, card: "routine" | "approval" = "routine", more = "") => {
    const page = await browser!.newPage({ viewport: { width, height } });
    await page.goto(`${base}?layout=${layout}&lang=en&skin=daylight&card=${card}&routine=${steps}&words=1&reply=long${more}`, { timeout: 120_000 });
    await page.locator("[data-inline-approval]").first().waitFor({ timeout: 90_000 });
    await page.evaluate(() => document.fonts.ready);
    const pane = (await page.locator("[data-transcript-viewport]").first().boundingBox())!;
    await page.mouse.move(pane.x + pane.width / 2, pane.y + 60);
    // scrolled away from the card, the floating copy takes it
    if (over) await expect.poll(async () => {
      // a scroll under way can bring it and take it back: it is there once it stays
      if (await page.locator(CARD).count()) await page.waitForTimeout(500);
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
    // the card and the "Go to latest" pill take their place; a line in sight is read in two frames
    await page.waitForTimeout(600);
    return page;
  };

  // [layout, width, height, over the composer, the card, its steps]
  const LONG = [
    ["sagax", 1280, 800, true, "routine", 60], ["grok", 390, 844, true, "routine", 60], ["claude", 390, 600, true, "routine", 60], ["dots", 1280, 480, false, "routine", 60],
    ["sagax", 1280, 800, true, "approval", 240], ["grok", 390, 844, true, "approval", 60], ["dots", 390, 600, false, "approval", 240],
  ] as const;

  for (const [layout, width, height, over, card, steps] of LONG) {
    it(`${layout} at ${width} by ${height}, ${over ? "over the composer" : "in the thread"}, ${card}: a long text answered with no scroll is not said shown`, async () => {
      const page = await open(layout, width, height, steps, over, card);
      try {
        const copies = await read(page);
        expect(copies.length, "copies that draw the text").toBeGreaterThan(0);
        for (const copy of copies) expect(copy.lines.filter((line) => !line).length, "lines out of sight").toBeGreaterThan(0);
        // D-20261226-002: a card that offers "Always allow" says it will keep no rule, in view with its three answers
        await expect.poll(() => warned(page), { timeout: 5_000, interval: 100 }).toEqual(card === "approval" ? [{ line: true, answers: [true, true, true] }] : []);
        const said = await confirm(page);
        expect(said.behavior).toBe("allow");
        expect(said.shown, "what the answer says it showed").toBeUndefined();
      } finally {
        await page.close();
      }
    }, 240_000);
  }

  for (const [layout, width, height, card] of [["sagax", 1280, 800, "routine"], ["grok", 390, 844, "routine"], ["claude", 390, 600, "routine"], ["grok", 390, 844, "approval"], ["sagax", 1280, 800, "approval"]] as const) {
    it(`${layout} at ${width} by ${height}, over the composer, ${card}: read to its end by the wheel, it is said shown`, async () => {
      const page = await open(layout, width, height, card === "approval" && layout !== "grok" ? 240 : 60, true, card);
      try {
        const text = page.locator(WORDS.map((selector) => `${CARD} ${selector}`).join(", ")).first();
        const unread = new Set<number>();
        const look = async () => (await read(page)).find((each) => each.floating)!.lines.forEach((line, at) => { if (line) unread.delete(at); });
        (await read(page)).find((each) => each.floating)!.lines.forEach((_, at) => unread.add(at));
        await look();
        expect(unread.size, "lines out of sight at first").toBeGreaterThan(0);
        const box = (await text.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, Math.max(box.y + 8, 60));
        for (let moves = 0; unread.size && moves < 400; moves += 1) {
          await page.mouse.wheel(0, 40);
          // a line counts once it stood in sight in two frames on end, however slow the machine
          await page.waitForTimeout(60);
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
          await look();
        }
        expect([...unread], "lines never whole in sight").toEqual([]);
        await page.waitForTimeout(300);
        const length = await whole(page);
        await expect.poll(() => warned(page), { timeout: 5_000, interval: 100 }).toEqual([]);
        const said = await confirm(page);
        expect(said).toMatchObject({ behavior: "allow", shown: length });
      } finally {
        await page.close();
      }
    }, 240_000);
  }

  it("grok keeps the French request readable above its answers at 390px", async () => {
    const page = await browser!.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await page.goto(`${base}?layout=grok&lang=fr&skin=daylight&card=approval`);
      await page.locator("[data-approval-detail]").first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const row = page.locator("[data-inline-approval]").first();
      const subject = await row.locator("[data-approval-detail] span").first().boundingBox();
      const answer = await row.locator("[data-decision=allow]").boundingBox();
      expect(subject!.width).toBeGreaterThan(100);
      expect(subject!.y + subject!.height).toBeLessThanOrEqual(answer!.y);
    } finally { await page.close(); }
  }, 120_000);

  // Something lies over the page, the card comes under it, then it leaves: no scroll, no change of size, nothing
  // written. The card stands whole in sight, and the answer says so, however it is given: the answers are drawn
  // beside the words, and a press by assistive tech comes with no pointer and no focus at all. What lies over the
  // page is the app's own shortcuts sheet, closed by Escape (the conversation at its end), or a plain cover that is
  // taken away (the conversation scrolled away from the card, which is then drawn over the composer).
  const COVER = "sagax-test-cover";
  const uncovered = async (layout: string, width: number, height: number, sheet: boolean, touch: boolean) => {
    const context = await browser!.newContext({ viewport: { width, height }, hasTouch: touch });
    const page = await context.newPage();
    if (!sheet) await page.addInitScript((id) => {
      document.addEventListener("DOMContentLoaded", () => {
        const cover = document.createElement("div");
        cover.id = id;
        cover.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#202020";
        document.body.append(cover);
      });
    }, COVER);
    await page.goto(`${base}?layout=${layout}&lang=en&skin=daylight&card=approval&routine=short&words=1&reply=long&late=1${sheet ? "&sheet=shortcuts" : ""}`, { timeout: 120_000 });
    await page.locator(sheet ? "dialog[open]" : "[data-transcript-viewport]").first().waitFor({ state: "attached", timeout: 90_000 });
    await page.evaluate(() => document.fonts.ready);
    if (!sheet) expect(await page.locator(`#${COVER}`).count(), "the cover").toBe(1);
    // the page is still, then the card comes, under what lies over the page
    await page.waitForTimeout(1500);
    expect(await page.locator("[data-inline-approval]").count(), "no card yet").toBe(0);
    await page.evaluate(() => (window as unknown as { __bringCard: () => void }).__bringCard());
    await page.locator("[data-inline-approval]").first().waitFor({ state: "attached", timeout: 30_000 });
    // under the cover no wheel reaches the conversation: it is moved away from the card by its own scroll
    if (!sheet) await expect.poll(async () => {
      if (layout === "grok") {
        // The conversation row stays in charge until it leaves the viewport.
        await page.locator("[data-transcript-viewport]").first().evaluate(pane => { pane.scrollTop = 0; });
        if (!await page.locator(`${CARD} [data-always-allow]`).isVisible()) return false;
        // the conversation may still be on its way to the card that came, which then has it back: away once it stays
        await page.waitForTimeout(500);
        return await page.locator(`${CARD} [data-always-allow]`).isVisible();
      }
      if (await page.locator(CARD).count()) return true;
      await page.evaluate(() => { document.querySelector("[data-transcript-viewport]")!.scrollTop -= 240; });
      return false;
    }, { timeout: 15_000, interval: 200 }).toBe(true);
    // the watch's last looks at a page that went still are over
    await page.waitForTimeout(2500);
    for (const copy of await read(page)) expect(copy.lines.some(Boolean), "a line in sight under what lies over the page").toBe(false);
    if (sheet) {
      await page.keyboard.press("Escape");
      await page.locator("dialog[open]").waitFor({ state: "detached", timeout: 15_000 });
    } else await page.evaluate((id) => document.getElementById(id)!.remove(), COVER);
    await page.waitForTimeout(1500);
    expect((await read(page)).some((copy) => copy.lines.length > 0 && copy.lines.every(Boolean)), "a copy with every line in sight once it left").toBe(true);
    return { context, page };
  };

  for (const [layout, width, height, sheet] of [["sagax", 1280, 800, true], ["grok", 390, 844, false], ["claude", 390, 600, false], ["dots", 1280, 800, true]] as const) {
    for (const by of ["a tap", "the keyboard", "a press with no pointer and no focus"] as const) {
      it(`${layout} at ${width} by ${height}, ${sheet ? "the shortcuts sheet closed over the conversation at its end" : "a cover taken away, the conversation scrolled away from the card"}: what lay over a short text left with no scroll; "Always allow" by ${by} says it was shown and keeps its rule`, async () => {
        const { context, page } = await uncovered(layout, width, height, sheet, by === "a tap");
        try {
          const length = await whole(page);
          const floating = (await read(page)).find((copy) => copy.allow)?.floating;
          expect(floating, "an answer in reach").not.toBeUndefined();
          expect(await warned(page), "a text whole in sight is not warned about").toEqual([]);
          const always = page.locator(`${floating ? CARD : `[data-inline-approval]:not(${CARD} *)`} [data-always-allow]`);
          if (by === "a tap") {
            const at = (await always.boundingBox())!;
            const touch = await context.newCDPSession(page);
            await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x + at.width / 2, y: at.y + at.height / 2 }] });
            await page.waitForTimeout(90);
            await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          } else if (by === "the keyboard") {
            await always.focus();
            await page.waitForTimeout(300);
            await page.keyboard.press("Enter");
          } else await always.evaluate((button: HTMLElement) => button.click());
          // the answer leaves once the lines in sight were counted: two frames at most
          await expect.poll(async () => (await answers(page)).length, { timeout: 5_000, interval: 50 }).toBe(1);
          expect((await answers(page))[0]).toMatchObject({ behavior: "allow", rule: "allow", shown: length });
          await page.waitForTimeout(300);
          expect(await answers(page), "one answer").toHaveLength(1);
        } finally {
          await context.close();
        }
      }, 240_000);
    }
  }

  for (const [layout, width, height, over, card] of [["sagax", 1280, 800, true, "routine"], ["grok", 390, 844, true, "routine"], ["sagax", 1280, 800, false, "routine"], ["grok", 390, 844, true, "approval"], ["claude", 1280, 800, false, "approval"]] as const) {
    it(`${layout} at ${width} by ${height}, ${over ? "over the composer" : "in the thread"}, ${card}: a text whole in sight is said shown, with no press more`, async () => {
      const page = await open(layout, width, height, "short", over, card);
      try {
        const copies = await read(page);
        expect(copies.some((copy) => copy.lines.length > 0 && copy.lines.every(Boolean)), "a copy with every line in sight").toBe(true);
        const length = await whole(page);
        await expect.poll(() => warned(page), { timeout: 5_000, interval: 100 }).toEqual([]);
        const said = await confirm(page);
        expect(said).toMatchObject({ behavior: "allow", shown: length });
      } finally {
        await page.close();
      }
    }, 240_000);
  }

  // The words went past the top of the window, or never came down to it, and the answers are what is left on screen.
  for (const [layout, width, height] of [["sagax", 1440, 900], ["grok", 1440, 900], ["claude", 390, 844], ["dots", 390, 844]] as const) {
    it(`${layout} at ${width} by ${height}, in the thread: a long action card scrolled past warns by its answers, and says no rule was kept`, async () => {
      // the sheet of a row shows 40 steps whole as it opens: its text is longer
      const page = await open(layout, width, height, layout === "grok" ? 240 : 40, false, "approval", "&facts=60&page=closed");
      try {
        const where = await inThread(page, layout);
        // the sheet opens on its first line: the person goes straight to its answers
        if (where === SHEET) {
          await page.locator(SHEET).evaluate((sheet) => { const box = sheet.firstElementChild!; box.scrollTop = box.scrollHeight; });
          await page.waitForTimeout(300);
        }
        const copy = (await read(page)).find((each) => each.allow)!;
        expect(copy.floating, "the card of the conversation").toBe(false);
        const text = await page.evaluate(({ words, where }) => words.map((selector) => document.querySelector(`${where} ${selector}`)).find(Boolean)!.getBoundingClientRect().bottom, { words: WORDS, where });
        expect(text, "the words stand above the window").toBeLessThanOrEqual(0);
        await expect.poll(() => warned(page), { timeout: 5_000, interval: 100 }).toEqual([{ line: true, answers: [true, true, true] }]);
        await page.locator(`${where} [data-always-allow]`).click();
        await expect.poll(async () => (await answers(page)).length, { timeout: 5_000, interval: 50 }).toBe(1);
        expect((await answers(page))[0]!.shown).toBeUndefined();
        await expect.poll(() => page.locator(where === SHEET ? ROW : "[data-approval-receipt]").innerText(), { timeout: 5_000 }).toContain("no rule kept");
      } finally {
        await page.close();
      }
    }, 240_000);
  }

  for (const [layout, width, height] of [["sagax", 1440, 900], ["grok", 390, 844], ["claude", 1440, 900], ["dots", 390, 844]] as const) {
    for (const kept of [true, false]) {
      it(`${layout} at ${width} by ${height}: a routine allowed for good, ${kept ? "read whole" : "part of it out of view"}, says under its schedule that ${kept ? "a" : "no"} rule was kept`, async () => {
        const page = await open(layout, width, height, kept ? "short" : 60, false, "routine", "&rule=1");
        try {
          const where = await inThread(page, layout);
          await expect.poll(async () => (await warned(page)).length, { timeout: 5_000, interval: 100 }).toBe(kept ? 0 : 1);
          await page.locator(`${where} [data-always-allow]`).first().click();
          const receipt = page.locator("[data-widget-frame=routine-schedule] [data-testid=routine-rule-receipt]");
          await receipt.waitFor({ timeout: 10_000 });
          expect((await receipt.innerText()).trim()).toBe(`Routine scheduled · ${kept ? "rule kept" : "no rule kept"}`);
          await receipt.getByRole("button").click();
          await expect.poll(() => receipt.innerText()).toContain(kept ? "Create routines" : "No rule was kept: part of the request had not been on screen.");
        } finally {
          await page.close();
        }
      }, 240_000);
    }
  }

  for (const card of ["routine", "act"] as const) {
    for (const [steps, kept, width] of [[1, true, 1440], [80, false, 1440], [80, false, 390]] as const) {
      it(`the Inbox tray at ${width}, ${card}, ${kept ? "whole in sight" : "longer than the tray"}: the line left after "Always allow" says that ${kept ? "a" : "no"} rule was kept`, async () => {
        const page = await browser!.newPage({ viewport: { width, height: 844 } });
        try {
          await page.goto(`${base.replace("interface-layouts", "app-shell-sidebar")}?lang=en&skin=daylight&tray=${card}&steps=${steps}`, { timeout: 120_000 });
          const always = page.locator("[data-inbox-open] [data-always-allow]");
          await always.waitFor({ timeout: 90_000 });
          await page.waitForTimeout(600);
          if (!kept) await always.scrollIntoViewIfNeeded();
          await expect.poll(() => page.locator("[data-inbox-open] [data-keeps-no-rule]").count(), { timeout: 5_000, interval: 100 }).toBe(kept ? 0 : 1);
          await always.click();
          const outcome = page.locator("[data-outcome=allow]");
          await outcome.waitFor({ timeout: 10_000 });
          const said = await outcome.innerText();
          expect(said).toContain(kept ? "Approved · rule kept" : "Approved · no rule kept");
          expect(said.includes("No rule was kept: part of the request had not been on screen.")).toBe(!kept);
        } finally {
          await page.close();
        }
      }, 240_000);
    }
  }
});
