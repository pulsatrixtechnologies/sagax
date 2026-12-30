// SAGAX_CUSTOMIZE_OUT keeps the gallery views for review.
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = process.env.SAGAX_CUSTOMIZE_OUT;
const executablePath = process.env.SAGAX_CAPTURE_CHROME;
const chrome = process.platform === "darwin" && !executablePath;
const available = chrome || existsSync(executablePath || chromium.executablePath());
const suite = available || process.env.SAGAX_UI_E2E === "1" ? describe : describe.skip;
const seven = {
  composerBar: { hidden: ["context", "usage"] },
  sidebar: { hidden: ["collapse"] },
  conversationHeader: { hidden: ["historyArrows", "botPanel"] },
  botPanelSections: { hidden: ["coding", "taskList"] },
};

function geometry() {
  const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
  const header = rect("[data-chat-header-bar]");
  const dock = rect("[data-composer-dock]");
  const chrome = document.querySelector("[data-ui-customize-chrome]");
  const below = document.querySelector('[data-composer-drop="below"] span');
  return {
    conversation: dock.top - header.bottom,
    bar: rect("[data-composer-box]").bottom,
    account: rect("[data-sidebar-foot]").bottom,
    top: chrome?.getBoundingClientRect().top ?? innerHeight,
    clearance: below ? below.getBoundingClientRect().top - rect("[data-composer-backdrop]").bottom : null,
  };
}

suite("Customize leaves the conversation and account usable (#11356)", () => {
  let gallery: ViteDevServer;
  let browser: Browser;
  let base: string;
  let cacheDir: string;
  beforeAll(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), "customize-gallery-"));
    gallery = await createServer({
      root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error",
      optimizeDeps: { entries: ["src/gallery/desktop-top.html"] },
      server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
    });
    await gallery.listen();
    base = gallery.resolvedUrls!.local[0]! + "src/gallery/desktop-top.html?panel=closed";
    browser = await chromium.launch({ headless: true, ...(chrome ? { channel: "chrome" } : { executablePath }) });
    if (out) mkdirSync(out, { recursive: true });
  }, 60000);
  afterAll(async () => {
    await browser?.close();
    await gallery?.close();
    await removeTempDir(cacheDir);
  });

  it("keeps a real live call movable and hideable", async () => {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    try {
      await page.goto(base + "&active=other");
      await page.locator('[data-ui-movable="focusPins"]').first().click({ button: "right" });
      await page.locator("[data-ui-customize-menu-action]").click();
      const slot = page.locator('[data-ui-movable="liveCall"]');
      await slot.locator("[data-ui-movable-handle]").waitFor();
      expect(await slot.locator("[data-live-chip]").isVisible()).toBe(true);
      const index = () => slot.evaluate(node => Array.from(node.parentElement!.children).indexOf(node));
      const start = await index();
      await slot.press("ArrowLeft");
      expect(await index()).toBeLessThan(start);
      await slot.locator("[data-ui-movable-hide]").click();
      await page.locator('[data-ui-customize-restore="liveCall"]').click();
      await slot.locator("[data-live-chip]").waitFor();
    } finally {
      await page.close();
    }
  }, 60000);

  async function openCustomize(page: Page, hidden: number, theme: string, locale: string) {
    if (hidden) await page.addInitScript(zones => {
      localStorage.setItem("sagax.uiLayout.v1", JSON.stringify({ version: 1, zones }));
    }, seven);
    const skin = theme === "dark" ? "pulsatrix" : "pulsatrix-light";
    await page.goto(`${base}&skin=${skin}&locale=${locale}`);
    await page.locator("[data-composer-box]").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const before = await page.evaluate(geometry);
    await page.locator('[data-ui-movable="focusPins"]').first().click({ button: "right" });
    await page.locator("[data-ui-customize-menu-action]").click();
    await page.locator("[data-ui-customize-toolbar]").waitFor();
    expect(await page.locator("[data-ui-customize-restore]").count()).toBe(hidden);
    return before;
  }

  async function waitForReserve(page: Page) {
    await page.waitForFunction(() => {
      const stack = document.querySelector<HTMLElement>("[data-ui-customize-chrome]")!;
      // The stack can stay at its cap while the trays inside it resize.
      // Wait for their transitions even when no screenshot finishes them.
      if (stack.getAnimations({ subtree: true }).some(animation => animation instanceof CSSTransition)) return false;
      return parseFloat(getComputedStyle(document.querySelector("#root > :first-child")!).paddingBottom) === stack.offsetHeight;
    });
  }

  for (const [width, height] of [[760, 520], [900, 600]] as const) {
    it(`${width}x${height} shows Restore and Save without scrolling`, async () => {
      for (const theme of ["dark", "light"]) {
        const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
        try {
          await openCustomize(page, 7, theme, "en");
          for (const state of ["closed", "open"]) {
            if (state === "open") await page.locator("[data-ui-customize-chrome] summary").click();
            await waitForReserve(page);
            const name = [width + "x" + height, "en", theme, 7, state].join("-");
            if (out) await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
            const box = await page.evaluate(geometry);
            const visible = await page.evaluate(() => {
              const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
              const inside = (selector: string, tray: string) => {
                const item = rect(selector);
                const bounds = rect(tray);
                return item.height > 0 && item.width > 0 && item.top >= Math.max(0, bounds.top)
                  && item.bottom <= Math.min(innerHeight, bounds.bottom)
                  && item.left >= Math.max(0, bounds.left) && item.right <= Math.min(innerWidth, bounds.right);
              };
              return {
                restore: inside("[data-ui-customize-restore]", "[data-ui-customize-hidden]"),
                save: inside("[data-ui-customize-save]", "[data-ui-customize-toolbar]"),
                setting: !!document.querySelector("[data-ui-customize-chrome] details[open]")
                  && inside("[data-ui-customize-chrome] label", "[data-ui-customize-chrome] details"),
              };
            });
            if (out) console.log(name, JSON.stringify({ ...box, ...visible }));
            expect.soft(box.conversation, name).toBeGreaterThan(0);
            expect.soft(box.bar, name).toBeLessThanOrEqual(box.top);
            expect.soft(box.top, name).toBeGreaterThanOrEqual(height * 0.6);
            expect.soft(visible.restore, name).toBe(true);
            expect.soft(visible.save, name).toBe(true);
            if (state === "open") expect.soft(visible.setting, name).toBe(true);
          }
        } finally {
          await page.close();
        }
      }
    }, 120000);
  }

  for (const [width, height] of [[1280, 800], [1440, 900]] as const) {
    for (const hidden of [0, 7]) {
      it(`${width}x${height}, ${hidden} hidden`, async () => {
        for (const locale of ["en", "fr"]) for (const theme of ["dark", "light"]) {
          const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
          try {
            const before = await openCustomize(page, hidden, theme, locale);
            for (const state of ["closed", "open"]) {
              if (state === "open") await page.locator("[data-ui-customize-chrome] summary").click();
              await waitForReserve(page);
              const name = [width + "x" + height, locale, theme, hidden, state].join("-");
              if (out) await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
              const box = await page.evaluate(geometry);
              if (out) console.log(name, before.conversation, JSON.stringify(box));
              expect.soft(box.conversation, name).toBeGreaterThanOrEqual(before.conversation / 2);
              expect.soft(box.conversation, name).toBeGreaterThanOrEqual(0);
              expect.soft(box.top, name).toBeGreaterThanOrEqual(height * 0.6);
              expect.soft(box.bar, name).toBeLessThanOrEqual(box.top);
              expect.soft(box.account, name).toBeLessThanOrEqual(box.top);
              if (!hidden) expect.soft(box.clearance, name).toBeGreaterThanOrEqual(0);
              else expect.soft(await page.locator("[data-composer-drop]").count(), name).toBe(0);
            }
            // The last setting and Restore button must be reachable without
            // shifting the Save bar or scrolling the app behind the trays.
            for (const selector of ["[data-piece-position]", ...(hidden ? ["[data-ui-customize-restore]"] : [])]) {
              const last = page.locator(selector).last();
              await last.scrollIntoViewIfNeeded();
              expect(await last.evaluate(node => {
                const box = node.getBoundingClientRect();
                const tray = node.closest("details, [data-ui-customize-hidden]")!.getBoundingClientRect();
                return box.top >= tray.top && box.bottom <= tray.bottom;
              })).toBe(true);
            }
          } finally {
            await page.close();
          }
        }
      }, 120000);
    }
  }
});
