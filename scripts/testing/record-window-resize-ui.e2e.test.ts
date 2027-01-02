// The record window opened from a chip in the chat is resized by its edges and
// by its four corners, end to end and headless (M-20261129-030): the real
// chip, the real HoverCard and the real window, over the record window's
// gallery (src/gallery/record-window.tsx), which answers like the detail route
// and keeps every write in memory. Nothing is mocked at the frame's edges,
// because that is where the bug lived: the frame clips with `overflow: hidden`,
// so the 3px a handle stuck past an edge were never reachable, and the
// bottom-right corner, where everyone reaches, held no handle at all.
//
// What is checked, dark and light, at the size the window opens at:
//   - it never opens flush against the app's window: 16px of room on each side
//     (M-20261127-124), so a corner can always be seized;
//   - the border answers with a resize cursor, and the corner with its own;
//   - a small grip is drawn at the bottom right corner;
//   - pulling that corner by 160px x 140px takes the size, within 2px;
//   - the size is kept for the type of window (M-20261127-147) and the ticket
//     opened again comes back at it;
//   - the head's close button and the foot's refresh still answer: the handles
//     cover no control of them.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a chrome-headless-shell or Chrome binary). Without one it is skipped with a
// notice; SAGAX_UI_E2E=1 makes the missing browser a failure.
// SAGAX_RECORD_RESIZE_OUT keeps the before and after captures; without it they
// go to a temp dir that is removed.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";
import { WINDOW, skins, startGallery } from "../capture/record-window-gallery.mjs";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping record window resize ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

/** A corner drag the test pulls by, and how much slack a composited frame leaves. */
const PULL = { dx: -160, dy: -140 };
const SLACK = 2;
/** The room the kept box always leaves to the app's window (RECORD_CARD_MARGIN). */
const MARGIN = 16;

interface Box { x: number, y: number, w: number, h: number, right: number, bottom: number }

suite("the record window opened from a chip in the chat resizes (M-20261129-030)", () => {
  let gallery: Awaited<ReturnType<typeof startGallery>> | undefined;
  let browser: Browser | undefined;
  let page: Page;
  const errors: string[] = [];
  const outDir = process.env.SAGAX_RECORD_RESIZE_OUT || mkdtempSync(join(tmpdir(), "record-resize-"));

  beforeAll(async () => {
    gallery = await startGallery();
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: "chrome" }) });
    page = await (await browser.newContext({ viewport: { width: 1320, height: 940 }, deviceScaleFactor: 2 })).newPage();
    page.on("pageerror", (error) => { errors.push(String(error).slice(0, 300)); });
    await page.route("https://desk.example/mark.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='#2563eb'/></svg>" }));
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    gallery?.stop();
    if (!process.env.SAGAX_RECORD_RESIZE_OUT) await removeTempDir(outDir);
  }, 60_000);

  /** The ticket opened the way the owner opens it: a click on its chip in the chat. */
  const openTicket = async (skin: string) => {
    await page.goto(`${gallery!.base}?${new URLSearchParams({ skin, lang: "fr", scene: "ticket" })}`);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForSelector("[data-gallery-chat] [data-record-link=\"ticket\"]", { timeout: 120_000 });
    await page.locator("[data-record-link=\"ticket\"]").first().click();
    await page.waitForSelector(`${WINDOW}[data-record-state="card"]`, { timeout: 30_000 });
    await page.waitForTimeout(700);
  };

  const box = async (): Promise<Box> => page.locator(WINDOW).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) };
  });

  /** What answers at a point of the app's window: the handle that owns it, and its cursor. */
  const at = (x: number, y: number) => page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(Math.round(px), Math.round(py));
    if (!el) return { handle: null, cursor: null };
    return {
      handle: el.getAttribute("data-record-window-edge") ?? el.getAttribute("data-record-window") ?? el.getAttribute("data-record-window-head") ?? "content",
      cursor: getComputedStyle(el).cursor,
    };
  }, [x, y]);

  const shot = (name: string) => page.screenshot({ path: join(outDir, `${name}.png`), animations: "disabled" });

  /** Grab one edge or corner and travel; the pointer stays over the card the whole way (a press outside it closes the card). */
  const pull = async (from: { x: number, y: number }, dx: number, dy: number) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(Math.round(from.x + dx / 2), Math.round(from.y + dy / 2), { steps: 6 });
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);
  };

  for (const { id: skin, label } of skins) {
    it(`resizes from the bottom right corner and keeps it (${label})`, async () => {
      await openTicket(skin);
      const before = await box();

      // never flush against the app's window: there is always room to seize a corner
      expect(before.x, "the window's room to the app's left").toBeGreaterThanOrEqual(MARGIN);
      expect(before.y, "the window's room to the app's top").toBeGreaterThanOrEqual(MARGIN);
      expect(1320 - before.right, "the window's room to the app's right").toBeGreaterThanOrEqual(MARGIN);
      expect(940 - before.bottom, "the window's room to the app's bottom").toBeGreaterThanOrEqual(MARGIN);

      // the whole border answers with a resize cursor, and the corner with its own
      // Six pixels lands on the curved border of the 20px frame. Drag
      // the same point whose grip and cursor we verify below.
      const corner = { x: before.right - 8, y: before.bottom - 8 };
      const sides = await Promise.all([
        at(before.x + 4, before.y + before.h / 2),
        at(before.right - 4, before.y + before.h / 2),
        at(before.x + before.w / 2, before.bottom - 4),
        at(corner.x, corner.y),
        at(before.x + 8, before.bottom - 8),
        at(before.right - 8, before.y + 8),
        at(before.x + 8, before.y + 8),
      ]);
      expect(sides.map((one) => one.cursor), `cursors on the border: ${JSON.stringify(sides)}`).toEqual(["col-resize", "col-resize", "row-resize", "nwse-resize", "nesw-resize", "nesw-resize", "nwse-resize"]);
      expect(sides.map((one) => one.handle)).toEqual(["w", "e", "s", "se", "sw", "ne", "nw"]);

      // the grip a person looks for, drawn at the bottom right corner
      const grip = await page.evaluate(() => {
        const el = document.querySelector('[data-record-window] [data-resize-corner="se"]');
        if (!el) return null;
        const after = getComputedStyle(el, "::after");
        return { content: after.content, size: `${after.width}x${after.height}`, image: after.backgroundImage };
      });
      expect(grip, "the corner's grip").not.toBeNull();
      expect(grip!.content).toBe("\"\"");
      expect(grip!.image).toContain("repeating-linear-gradient");

      await shot(`before-${label}`);
      await pull(corner, PULL.dx, PULL.dy);
      const after = await box();
      await shot(`after-${label}`);
      expect(Math.abs(after.w - (before.w + PULL.dx)), `width ${before.w} -> ${after.w}`).toBeLessThanOrEqual(SLACK);
      expect(Math.abs(after.h - (before.h + PULL.dy)), `height ${before.h} -> ${after.h}`).toBeLessThanOrEqual(SLACK);
      // the corner pulled is the corner held: the top left did not move
      expect(after.x).toBe(before.x);
      expect(after.y).toBe(before.y);

      // kept for this type of window, and the ticket opened again comes back at it
      const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("sagax.recordWindows.v1") ?? "{}")) as Record<string, { w?: number, h?: number }>;
      expect(Math.abs((kept["nimbus_desk/ticket"]?.w ?? 0) - after.w)).toBeLessThanOrEqual(SLACK);
      expect(Math.abs((kept["nimbus_desk/ticket"]?.h ?? 0) - after.h)).toBeLessThanOrEqual(SLACK);
      await page.locator('button[aria-label="Fermer"]').first().click();
      await page.waitForSelector(WINDOW, { state: "detached", timeout: 15_000 });
      await page.locator("[data-record-link=\"ticket\"]").first().click();
      await page.waitForSelector(`${WINDOW}[data-record-state="card"]`, { timeout: 30_000 });
      await page.waitForTimeout(700);
      const again = await box();
      expect(Math.abs(again.w - after.w), "the size held across a close and an open").toBeLessThanOrEqual(SLACK);
      expect(Math.abs(again.h - after.h), "the size held across a close and an open").toBeLessThanOrEqual(SLACK);

      // the handles cover no control: the head closes, the foot refreshes
      await page.locator("[data-record-refresh]").first().click();
      await page.waitForTimeout(300);
      expect(await box(), "the window is still open").not.toBeNull();
      await page.locator('button[aria-label="Fermer"]').first().click();
      await page.waitForSelector(WINDOW, { state: "detached", timeout: 15_000 });

      // and none of it threw in the page
      expect(errors, `page errors: ${JSON.stringify(errors)}`).toEqual([]);
    }, 180_000);
  }
});
