// A routine card that is confirmed only once its whole request was on screen
// (src/lib/request-review.ts), floating over the composer: its answers stay
// in reach while the request is open, and Confirm comes with the last line in
// sight. happy-dom has no layout, so this is measured in a real browser,
// headless, on the gallery's real ChatView, in the five interface layouts, at
// desktop width and at a phone's.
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

/** The floating card: each answer, and whether a click on it lands; and
 * whether the last line of the request is what the page shows there. */
const read = (page: Page) => page.evaluate((selector) => {
  const card = document.querySelector(selector)!;
  const lands = (element: Element, x: number, y: number) => element.contains(document.elementFromPoint(x, y));
  const text = card.querySelector("[data-request-text]");
  let lastLine = false;
  // the part of the text in sight, in its own heights
  let from = 0;
  let to = 0;
  if (text) {
    const box = text.getBoundingClientRect();
    const rows: number[] = [];
    for (let y = Math.ceil(box.top); y < box.bottom; y += 2) if (lands(text, box.left + box.width / 10, y)) rows.push(y - box.top);
    from = rows[0] ?? 0;
    to = rows.at(-1) ?? 0;
    const range = document.createRange();
    range.selectNodeContents(text.querySelector("[data-request-instructions]")!);
    const rect = [...range.getClientRects()].at(-1)!;
    lastLine = lands(text, rect.left + 2, rect.top + 2) && lands(text, rect.right - 2, rect.bottom - 2);
  }
  return {
    from,
    to,
    answers: [...card.querySelectorAll<HTMLElement>("[data-decision]")].map((button) => {
      const { left, top, width, height } = button.getBoundingClientRect();
      const whole = [0.1, 0.5, 0.9].every((at) => lands(button, left + width / 2, top + height * at));
      return `${button.dataset.decision}${whole ? "" : " out of reach"}`;
    }),
    lastLine,
  };
}, CARD);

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

  const open = async (layout: string, width: number, height: number) => {
    const page = await browser!.newPage({ viewport: { width, height } });
    await page.goto(`${base}?layout=${layout}&lang=en&skin=daylight&card=routine&reply=long${layout === "duet" && width < 500 ? "&bot=primary" : ""}`);
    await page.locator("[data-proposal-body]").first().waitFor({ timeout: 90_000 });
    await page.evaluate(() => document.fonts.ready);
    // scrolled away from the card, the floating copy takes it
    const pane = (await page.locator("[data-transcript-viewport]").first().boundingBox())!;
    await page.mouse.move(pane.x + pane.width / 2, pane.y + 60);
    await expect.poll(async () => {
      if (await page.locator(CARD).count()) return true;
      await page.mouse.wheel(0, -120);
      return false;
    }, { timeout: 15_000, interval: 200 }).toBe(true);
    await page.locator(`${CARD} [data-decision=review]`).click();
    await page.locator(`${CARD} [data-request-text]`).waitFor();
    return page;
  };

  const layouts = ["sagax", "grok", "claude", "duet", "dots"];
  for (const [width, height, only] of [[1280, 860, layouts], [390, 844, layouts], [390, 667, ["duet"]], [844, 390, ["dots"]]] as const) {
    for (const layout of only) {
      it(`${layout} at ${width} by ${height}: the answers stay in reach, Confirm comes with the last line`, async () => {
        const page = await open(layout, width, height);
        try {
          let seen = 10; // the text's padding
          const look = async (answers: string[], lastLine: boolean) => {
            const now = await read(page);
            expect(now).toMatchObject({ answers, lastLine });
            // no line went by unseen
            if (now.to > now.from) expect(now.from).toBeLessThanOrEqual(seen);
            seen = Math.max(seen, now.to);
          };
          await look(["deny", "review"], false);
          for (let pages = 0; pages < 40 && await page.locator(`${CARD} [data-decision=review]`).count(); pages++) {
            await look(["deny", "review"], false);
            await page.locator(`${CARD} [data-decision=review]`).click();
          }
          await look(["deny", "allow"], true);
        } finally {
          await page.close();
        }
      }, 150_000);
    }
  }

  it("the keyboard reads it to the end, then reaches Confirm", async () => {
    const page = await open("duet", 390, 844);
    try {
      await page.locator(`${CARD} [data-request-text]`).focus();
      await page.keyboard.press("PageDown");
      expect((await read(page)).answers).toEqual(["deny", "review"]);
      await page.keyboard.press("End");
      await page.locator(`${CARD} [data-decision=allow]`).waitFor({ timeout: 5_000 });
      expect(await read(page)).toMatchObject({ answers: ["deny", "allow"], lastLine: true });
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.decision)).toBe("allow");
    } finally {
      await page.close();
    }
  }, 150_000);
});
