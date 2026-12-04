import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MARK, skins, startGallery, WINDOW } from "../capture/record-window-gallery.mjs";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || chromium.executablePath();
const available = existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
const outDir = process.env.SAGAX_RECORD_CHIP_OUT;
const suite = available || required ? describe : describe.skip;

suite("record chip width in a bot reply", () => {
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

  for (const width of [1280, 700, 390]) {
    for (const { id: skin, label } of skins) {
      it(`fits long names in prose and list items at ${width}px in ${label} mode`, async () => {
        const page = await browser!.newPage({ viewport: { width, height: width === 390 ? 700 : 650 } });
        try {
          await page.route("https://desk.example/mark.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: MARK }));
          const lang = label === "dark" ? "fr" : "en";
          const query = new URLSearchParams({ skin, lang, scene: "chip-overflow" });
          const url = `${gallery!.base}?${query}`;
          const bubble = page.locator('[data-mid="reply"] [data-chat-bubble]');
          const prose = bubble.locator('p [data-record-link="ticket"]');
          const list = bubble.locator('li [data-record-link="ticket"]');
          const longItem = list.first();
          await page.goto(url);
          // A cold Vite server can invalidate the first document while optimizing dependencies.
          await longItem.waitFor({ timeout: 20_000 }).catch(async () => {
            await page.goto(url);
            await longItem.waitFor({ timeout: 60_000 });
          });
          await page.evaluate(() => document.fonts.ready);
          if (outDir) await page.screenshot({ path: join(outDir, `${label}-${width}.png`), animations: "disabled" });

          for (const chip of [prose, longItem]) {
            const layout = await chip.evaluate((button) => {
              const line = button.closest("p, li")!;
              const name = button.querySelector("span:last-child")!;
              const rect = button.getBoundingClientRect();
              const nameStyle = getComputedStyle(name);
              return {
                overflow: rect.right - line.getBoundingClientRect().right,
                truncated: name.scrollWidth > name.clientWidth,
                ellipsis: nameStyle.textOverflow,
                whiteSpace: nameStyle.whiteSpace,
              };
            });
            expect(layout.overflow, "pixels past the available line width").toBeLessThanOrEqual(1);
            expect(layout.truncated).toBe(true);
            expect(layout.ellipsis).toBe("ellipsis");
            expect(layout.whiteSpace).toBe("nowrap");
            const name = (await chip.textContent())!;
            expect(name.length).toBeGreaterThan(120);
            expect(await chip.getAttribute("title")).toBe(name);
            expect(await chip.and(page.getByRole("button", { name })).count()).toBe(1);
          }

          const shortName = list.last().locator("span:last-child");
          expect(await shortName.evaluate((name) => name.scrollWidth <= name.clientWidth)).toBe(true);
          if (width === 390) await longItem.click();
          else await longItem.press("Enter");
          await page.locator(`${WINDOW}[data-record-state="card"]`).waitFor();
          await page.keyboard.press("Escape");
          await page.locator(WINDOW).waitFor({ state: "hidden" });
        } finally {
          await page.close();
        }
      }, 150_000);
    }
  }
});
