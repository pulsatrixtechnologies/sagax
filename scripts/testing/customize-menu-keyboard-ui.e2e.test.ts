// #11226: the Customize menu opened from the keyboard, with real keys in a real
// browser. The command under it removes teams without asking, so a focus left
// on that command turned Enter into a removal. The Menu key stands for Shift+F10
// too: both send the same contextmenu event, but macOS sends none for Shift+F10.
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startGallery } from "../capture/record-window-gallery.mjs";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || chromium.executablePath();
const suite = existsSync(executablePath) || process.env.SAGAX_UI_E2E === "1" ? describe : describe.skip;

const COMMAND = '[data-ui-movable="removeEmpty"] button';
const POPUP = "[data-ui-customize-menu]";
const ACTION = "[data-ui-customize-menu-action]";

suite("Customize menu from the keyboard (#11226)", () => {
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

  const focused = (page: Page, selector: string) =>
    page.evaluate((query) => document.activeElement === document.querySelector(query), selector);

  async function open(): Promise<Page> {
    const page = await browser!.newPage({ viewport: { width: 1000, height: 700 }, reducedMotion: "reduce" });
    const url = `${gallery!.base.replace("record-window.html", "team-map.html")}?empty=1&lang=en`;
    const add = page.locator("[data-team-map-add] summary");
    await page.goto(url);
    // A cold Vite server can invalidate the first document while optimizing dependencies.
    await add.waitFor({ timeout: 20_000 }).catch(async () => {
      await page.goto(url);
      await add.waitFor({ timeout: 60_000 });
    });
    await add.focus();
    await page.keyboard.press("Enter");
    await page.locator(COMMAND).waitFor();
    for (let step = 0; step < 8 && !await focused(page, COMMAND); step += 1) await page.keyboard.press("Tab");
    expect(await focused(page, COMMAND)).toBe(true);
    return page;
  }

  it("Enter chooses Customize and never runs the command under the menu", async () => {
    const page = await open();
    try {
      await page.keyboard.press("ContextMenu");
      await page.locator(POPUP).waitFor();
      expect(await focused(page, ACTION)).toBe(true);
      await page.keyboard.press("Enter");
      await page.locator("html[data-ui-customize]").waitFor({ state: "attached" });
      expect(await page.locator(POPUP).count()).toBe(0);
      expect(await page.locator("[role=status]", { hasText: "removed" }).count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 150_000);

  it("Escape closes it and gives the focus back to the command", async () => {
    const page = await open();
    try {
      await page.keyboard.press("ContextMenu");
      await page.locator(POPUP).waitFor();
      expect(await focused(page, ACTION)).toBe(true);
      await page.keyboard.press("Escape");
      await page.locator(POPUP).waitFor({ state: "detached" });
      expect(await focused(page, COMMAND)).toBe(true);
      expect(await page.locator(COMMAND).isVisible()).toBe(true);
    } finally {
      await page.close();
    }
  }, 150_000);

  it("Shift+Tab closes it and goes on to the command before", async () => {
    const page = await open();
    try {
      const before = await page.locator("[data-team-map-add] [data-ui-movable]").evaluateAll((rows) => rows.at(-2)?.getAttribute("data-ui-movable"));
      await page.keyboard.press("ContextMenu");
      await page.locator(POPUP).waitFor();
      await page.keyboard.press("Shift+Tab");
      await page.locator(POPUP).waitFor({ state: "detached", timeout: 5_000 });
      expect(await page.evaluate(() => document.activeElement?.closest("[data-ui-movable]")?.getAttribute("data-ui-movable"))).toBe(before);
    } finally {
      await page.close();
    }
  }, 150_000);

  it("a right click opens it without moving the focus or closing the Add menu", async () => {
    const page = await open();
    try {
      await page.locator("[data-team-map-add] summary").focus();
      await page.locator(COMMAND).click({ button: "right" });
      await page.locator(POPUP).waitFor();
      expect(await focused(page, ACTION)).toBe(false);
      expect(await page.locator(COMMAND).isVisible()).toBe(true);
    } finally {
      await page.close();
    }
  }, 150_000);
});
