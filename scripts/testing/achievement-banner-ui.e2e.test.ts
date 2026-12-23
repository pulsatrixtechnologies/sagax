// The earned banner's words, laid out by a real browser with the shipped
// stylesheet and face (#10013): every banner stays short enough for the 72px of
// backdrop above Settings on a phone, and no line is cut.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ACHIEVEMENTS } from "../../shared/achievements-catalog";
import { AchievementGroupToast, AchievementToast } from "../../src/components/achievements/AchievementToaster";
import { loadLocale, setLocale } from "../../src/lib/i18n";

const root = fileURLToPath(new URL("../..", import.meta.url));
const executablePath = process.env.SAGAX_CAPTURE_CHROME || chromium.executablePath();
const available = existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
const suite = available || required ? describe : describe.skip;

const css = readFileSync(join(root, "src/components/achievements/achievements.css"), "utf8");
const font = readFileSync(join(root, "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2")).toString("base64");
const shell = `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Geist; font-weight: 100 900; src: url(data:font/woff2;base64,${font}); }
  * { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; }
  body { font-family: Geist, sans-serif; line-height: 1.5; }
  svg { display: block; }
  ${css}
</style><body></body>`;

/** The most a banner may stand: a 72px backdrop, less the 4px kept above and under it. */
const TALLEST = 64;
/** The longest names, side by side in one banner. */
const LONG_GROUP = ["command-collector", "best-friends", "hands-off", "on-schedule", "polite-interrupt"];

const toasts = () => ACHIEVEMENTS.map((item) => renderToStaticMarkup(createElement(AchievementToast, { id: item.id, leaving: false, onDismiss: () => {} })));
const group = () => renderToStaticMarkup(createElement(AchievementGroupToast, { ids: LONG_GROUP, leaving: false, onDismiss: () => {} }));

async function measure(page: Page, banners: string[]) {
  await page.evaluate((html) => {
    document.body.innerHTML = html.map((banner) => `<div class="achievement-toaster" style="position:static;transform:none">${banner}</div>`).join("");
  }, banners);
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".achievement-toast")].map((toast) => {
    const lines = [...toast.querySelectorAll<HTMLElement>(".achievement-toast-kicker-text, .achievement-toast-name, .achievement-toast-reward")];
    return {
      id: toast.dataset.achievementToast,
      height: toast.offsetHeight,
      cut: lines.filter((line) => line.scrollWidth > line.clientWidth || line.scrollHeight > line.clientHeight + 1).map((line) => line.textContent),
    };
  }));
}

suite("the earned banner's words", () => {
  let browser: Browser | undefined;
  beforeAll(async () => {
    browser = await chromium.launch({ headless: true, executablePath });
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
    setLocale("en");
  });

  for (const locale of ["en", "fr"]) {
    for (const width of [390, 768, 1440]) {
      it(`are whole and fit above a window at ${width}px in ${locale}`, async () => {
        await loadLocale(locale);
        const page = await browser!.newPage({ viewport: { width, height: 844 } });
        try {
          await page.setContent(shell);
          const shown = await measure(page, [...toasts(), group()]);
          expect(shown).toHaveLength(ACHIEVEMENTS.length + 1);
          expect(shown.filter((banner) => banner.height > TALLEST || banner.cut.length)).toEqual([]);
        } finally {
          await page.close();
        }
      }, 60_000);
    }
  }
});
