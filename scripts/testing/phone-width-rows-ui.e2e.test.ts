// #10221, what only a real browser can tell about the one-line tab rows and the
// voice row: a keyboard focus ring is cut by no ancestor, the usage tabs stay
// in their card, and the chosen voice keeps the room it had before.
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a Chrome binary, run headless). Without one it is skipped with a notice;
// SAGAX_UI_E2E=1 makes the missing browser a failure.
import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { REPO_ROOT } from "./preview-fixture.ts";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping phone width rows ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

const WIDTHS = [320, 390, 1440] as const;
/** The width of the chosen voice's name at 320 px before #10221 touched the row, per language. */
const VOICE_NAME_BEFORE = { fr: 83, en: 75 } as const;

/** The ancestors that cut the focus ring (outline or outer shadow) of the focused element. */
const cutting = (page: Page) => page.evaluate(() => {
  const node = document.activeElement as HTMLElement;
  const style = getComputedStyle(node);
  let reach = style.outlineStyle === "none" ? 0 : Math.max(0, parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth));
  for (const shadow of style.boxShadow.split(/,(?![^(]*\))/)) {
    const lengths = shadow.match(/-?[\d.]+px/g);
    if (shadow.includes("inset") || !lengths || /(rgba\([^)]*,\s*0\)|\/\s*0\))/.test(shadow)) continue;
    reach = Math.max(reach, parseFloat(lengths[3] ?? "0"));
  }
  const box = node.getBoundingClientRect();
  const cut: string[] = [];
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const look = getComputedStyle(parent);
    const clips = look.overflowX !== "visible" || look.overflowY !== "visible";
    if (!clips && look.maskImage === "none") continue;
    const frame = parent.getBoundingClientRect();
    const over = [frame.left - (box.left - reach), frame.top - (box.top - reach), box.right + reach - frame.right, box.bottom + reach - frame.bottom];
    if (over.some((px) => px > 0.5)) cut.push(`${node.textContent}: ${over.map((px) => Math.round(px)).join("/")} past ${parent.getAttribute("role") ?? parent.className}`);
  }
  return { keyboard: node.matches(":focus-visible"), ringed: style.outlineStyle !== "none", cut };
});

suite("phone width rows on the real renderer (#10221)", () => {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    vite = await createServer({
      root: REPO_ROOT,
      configFile: join(REPO_ROOT, "vite.gallery.config.ts"),
      logLevel: "error",
      ...(process.env.SAGAX_UI_CACHE_DIR ? { cacheDir: process.env.SAGAX_UI_CACHE_DIR } : {}),
      server: { host: "127.0.0.1", port: 0 },
    });
    await vite.listen(0);
    base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/src/gallery`;
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await vite?.close();
  });

  const open = async (width: number, url: string, ready: string, reducedMotion: "reduce" | "no-preference" = "reduce") => {
    const page = await browser!.newPage({ viewport: { width, height: 844 }, reducedMotion });
    // a cold Vite server can drop the first documents while it optimizes dependencies
    for (let attempt = 1; ; attempt += 1) {
      await page.goto(`${base}/${url}`);
      try {
        await page.locator(ready).first().waitFor({ timeout: 60_000 });
        break;
      } catch (error) {
        if (attempt === 3) throw error;
      }
    }
    return page;
  };

  const profile = "bot-profile.html?section=overview&lang=fr";
  const usage = "settings-pages.html?section=usage&usage=three";

  it.each([profile, usage + "&lang=fr"])("accepts lower tab clicks with overlay scrollbars installed: %s", async (url) => {
    const page = await open(390, url, ".tab-row button");
    try {
      await page.evaluate("import('/src/lib/overlay-scrollbars.ts').then(module => { module.installOverlayScrollbars() })");
      const tab = page.locator(".tab-row button").nth(1);
      await tab.scrollIntoViewIfNeeded();
      const box = (await tab.boundingBox())!;
      const x = box.x + box.width / 2, y = box.y + box.height * 0.7;
      await page.mouse.move(x, y);
      await page.waitForTimeout(200);
      await page.mouse.click(x, y);
      await expect.poll(() => tab.getAttribute(url === profile ? "aria-selected" : "aria-pressed")).toBe("true");
    } finally {
      await page.close();
    }
  });

  it("keeps the selected profile tab visible when the window narrows", async () => {
    const page = await open(1440, profile, "[data-bot-profile-tabs] [role=tab]");
    try {
      const row = page.locator("[data-bot-profile-tabs]");
      const tab = row.getByRole("tab", { name: "Analytique" });
      await tab.click();
      await expect.poll(() => tab.getAttribute("aria-selected")).toBe("true");
      await page.setViewportSize({ width: 320, height: 844 });
      await expect.poll(() => tab.evaluate(node => {
        const frame = node.closest('[role="tablist"]')!.getBoundingClientRect();
        const rect = node.getBoundingClientRect();
        return Math.max(frame.left - rect.left, rect.right - frame.right);
      })).toBeLessThanOrEqual(0.5);
    } finally {
      await page.close();
    }
  });

  it("consumes vertical wheel input only while the profile row can move", async () => {
    const page = await open(320, profile, "[data-bot-profile-tabs]");
    try {
      const result = await page.locator("[data-bot-profile-tabs]").evaluate(row => {
        const wheel = () => row.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 40 }));
        const allowsPageScroll = wheel();
        const moved = row.scrollLeft > 0;
        row.scrollLeft = row.scrollWidth;
        return { allowsPageScroll, moved, atEnd: wheel() };
      });
      expect(result).toEqual({ allowsPageScroll: false, moved: true, atEnd: true });
    } finally {
      await page.close();
    }
  });

  it("shows By project in full at 390px", async () => {
    const page = await open(390, usage + "&lang=en", "[data-usage-segments] button");
    try {
      await page.evaluate(() => document.fonts.ready);
      const row = page.locator("[data-usage-segments] .tab-row");
      expect(await row.getByText("By project", { exact: true }).isVisible()).toBe(true);
      expect(await row.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    } finally {
      await page.close();
    }
  });

  it.each(["en", "fr"])("keeps the voice name width at 390px (%s)", async lang => {
    const page = await open(390, `settings-pages.html?section=bot&providers=1&long=1&lang=${lang}`, "[data-voice-provider-test]");
    try {
      const picker = page.locator("[data-voice-provider-voice] button");
      await picker.click();
      await page.getByRole("option").filter({ hasText: "Example voice for the front desk" }).click({ timeout: 10_000 });
      const name = picker.locator("span.truncate");
      expect(await name.textContent()).toContain("Example voice");
      expect(await name.evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(157);
    } finally {
      await page.close();
    }
  });

  it.each(["system", "app"])("keeps the overflow cue with reduced motion from the %s", async (source) => {
    for (const [url, selector] of [
      ["bot-profile.html?section=overview&lang=fr", "[data-bot-profile-tabs]"],
      ["settings-pages.html?section=usage&usage=three&lang=fr", "[data-usage-segments] .tab-row"],
    ] as const) {
      const page = await open(320, url, selector, source === "app" ? "no-preference" : "reduce");
      try {
        if (source === "app") {
          await page.evaluate(() => { document.documentElement.dataset.reducedMotion = "true"; });
        }
        const row = page.locator(selector);
        await page.evaluate(() => document.fonts.ready);
        expect(await row.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
        const edges = () => row.evaluate(el => {
          const css = getComputedStyle(el);
          return ["left", "right"].map(side => css.getPropertyValue("--tab-row-" + side).trim());
        });
        await expect.poll(edges).toEqual(["0px", "24px"]);
        await row.evaluate(el => { el.scrollLeft = el.scrollWidth; });
        await expect.poll(edges).toEqual(["24px", "0px"]);
      } finally {
        await page.close();
      }
    }
  }, 240_000);

  it("starts the profile pill at its previous screen position when selection scrolls the row", async () => {
    const page = await open(320, "bot-profile.html?section=overview&lang=fr", "[data-bot-profile-tabs] [data-tab-indicator]", "no-preference");
    try {
      await page.evaluate(() => document.fonts.ready);
      const row = page.locator("[data-bot-profile-tabs]");
      for (const index of [2, 3, 0]) {
        const step = await row.evaluate(async (el, at) => {
          const pill = () => el.querySelector("[data-tab-indicator]")!;
          const before = pill().getBoundingClientRect().left;
          const scroll = el.scrollLeft;
          // A DOM click avoids Playwright scrolling the target first.
          el.querySelectorAll<HTMLElement>('[role="tab"]')[at]!.click();
          await new Promise(requestAnimationFrame);
          const animation = pill().getAnimations()[0]!;
          animation.pause();
          animation.currentTime = 0;
          const start = pill().getBoundingClientRect().left;
          animation.finish();
          return { before, start, scrolled: el.scrollLeft !== scroll };
        }, index);
        expect(step.scrolled).toBe(true);
        expect(Math.abs(step.start - step.before)).toBeLessThan(1);
      }
    } finally {
      await page.close();
    }
  }, 240_000);

  it.each(WIDTHS)("draws the whole focus ring on the bot profile's tabs at %ipx", async (width) => {
    const page = await open(width, "bot-profile.html?section=overview&lang=fr", "[data-bot-profile-tabs] [role=tab]");
    try {
      const tabs = page.locator("[data-bot-profile-tabs] [role=tab]");
      const count = await tabs.count();
      await page.keyboard.press("Shift");
      await tabs.first().focus();
      for (let index = 0; index < count; index += 1) {
        if (index) await page.keyboard.press("ArrowRight");
        await page.waitForFunction((at) => document.activeElement === document.querySelectorAll("[data-bot-profile-tabs] [role=tab]")[at], index);
        await page.waitForTimeout(200);
        expect(await cutting(page), `tab ${index}`).toEqual({ keyboard: true, ringed: true, cut: [] });
      }
    } finally {
      await page.close();
    }
  }, 240_000);

  it.each(WIDTHS)("draws the whole focus ring on the usage tabs at %ipx, inside their card", async (width) => {
    const page = await open(width, "settings-pages.html?section=usage&usage=three&lang=fr", "[data-usage-segments] button");
    try {
      const tabs = page.locator("[data-usage-segments] button");
      const count = await tabs.count();
      await page.keyboard.press("Shift");
      await tabs.first().focus();
      for (let index = 0; index < count; index += 1) {
        if (index) await page.keyboard.press("Tab");
        await page.waitForTimeout(200);
        expect(await cutting(page), `tab ${index}`).toEqual({ keyboard: true, ringed: true, cut: [] });
      }
      const past = await page.locator("[data-usage-segments]").evaluate((node) =>
        node.getBoundingClientRect().right - node.closest("[data-usage-breakdown]")!.getBoundingClientRect().right);
      expect(past, "the tabs stay in their card").toBeLessThanOrEqual(0.5);
    } finally {
      await page.close();
    }
  }, 240_000);

  it.each(["fr", "en"] as const)("keeps the chosen voice readable beside a 44 px test button at 320px (%s)", async (lang) => {
    const page = await open(320, `settings-pages.html?section=bot&providers=1&long=1&lang=${lang}`, "[data-voice-provider-test]");
    try {
      const row = await page.locator("[data-settings-row='voiceProviders.voice']").evaluate((node) => {
        const button = node.querySelector("[data-voice-provider-test]")!.getBoundingClientRect();
        return {
          name: node.querySelector("[data-voice-provider-voice] button span.truncate")!.clientWidth,
          height: button.height,
          past: button.right - node.getBoundingClientRect().right,
        };
      });
      expect(row.name).toBeGreaterThanOrEqual(VOICE_NAME_BEFORE[lang]);
      expect(row.height).toBeGreaterThanOrEqual(44);
      expect(row.past).toBeLessThanOrEqual(0);
    } finally {
      await page.close();
    }
  }, 240_000);
});
