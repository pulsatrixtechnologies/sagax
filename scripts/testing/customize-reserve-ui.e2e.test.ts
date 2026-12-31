// SAGAX_CUSTOMIZE_OUT keeps the gallery views for review.
import { writeFileSync, existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type Request } from "playwright";
import { build, preview, type PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = process.env.SAGAX_CUSTOMIZE_OUT;
// A push runs every layout at its widest and narrowest, in one language and theme. The review run (the variable
// above) takes the whole grid: it needs six minutes on a quiet computer, too long for each push.
const full = Boolean(out);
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

// Chrome can lose a local script on a network change.
// A completed navigation then leaves an empty document. Only repeat that
// interrupted load, before any interaction or geometry assertions.
async function loadGallery(page: Page, url: string) {
  let interrupted = false;
  const failed = (request: Request) => {
    if (request.resourceType() === "script" && request.failure()?.errorText === "net::ERR_NETWORK_CHANGED") {
      interrupted = true;
    }
  };
  page.on("requestfailed", failed);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      interrupted = false;
      await page.goto(url);
      if (!interrupted) break;
      if (attempt === 2) throw new Error("Gallery module loading interrupted by network changes");
    }
  } finally {
    page.off("requestfailed", failed);
  }
  await page.locator("[data-composer-box]").waitFor();
  await page.evaluate(() => document.fonts.ready);
}

// Let the preset's first layout and ResizeObserver updates reach the
// screen before sampling the gallery's normal (non-Customize) geometry.
async function nextPaint(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() =>
    requestAnimationFrame(() => resolve()))));
}

function geometry() {
  const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
  const header = rect("[data-chat-header-bar]");
  const dock = rect("[data-composer-dock]");
  const chrome = document.querySelector("[data-ui-customize-chrome]");
  const below = document.querySelector('[data-composer-drop="below"] span');
  const bounds = ({ x, y, width, height }: DOMRect) => ({ x, y, width, height });
  const frame = (selector: string) => bounds(rect(selector));
  const messages = Array.from(document.querySelectorAll("[data-transcript-viewport] [data-chat-bubble]"),
    node => bounds(node.getBoundingClientRect()));
  const field = frame('[data-composer-box] textarea:not([aria-hidden])');

  const stack = chrome?.getBoundingClientRect();
  const account = frame("[data-icon-rail] > :last-child, [data-sidebar-foot]");
  const editor = frame("[data-composer-box]");
  return {
    frames: { messages, field, conversation: frame("[data-transcript-viewport]"), editor, column: frame("[data-sidebar]"), account },
    firstMessageClearance: messages[0]!.y - header.bottom,
    conversation: dock.top - header.bottom,
    bar: editor.y,
    account: account.y,
    bottom: stack?.bottom ?? 0,
    height: stack?.height ?? 0,
    clearance: below ? below.getBoundingClientRect().top - rect("[data-composer-backdrop]").bottom : null,
  };
}

suite("Customize leaves the conversation and account usable (#11356)", () => {
  let gallery: PreviewServer;
  let browser: Browser;
  let base: string;
  let cacheDir: string;
  beforeAll(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), "customize-gallery-"));
    // Bundle the gallery once. Fresh contexts otherwise request thousands
    // of individual modules before the first control can mount.
    const config = {
      root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error",
      build: {
        outDir: join(cacheDir, "dist"), minify: false,
        rollupOptions: { input: join(root, "src/gallery/desktop-top.html") },
      },
    } as const;
    await build(config);
    gallery = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 } });
    base = gallery.resolvedUrls!.local[0]! + "src/gallery/desktop-top.html?panel=closed";
    browser = await chromium.launch({ headless: true, ...(chrome ? { channel: "chrome" } : { executablePath }) });
    if (out) mkdirSync(out, { recursive: true });
  }, 180000);
  afterAll(async () => {
    await browser?.close();
    await gallery?.close();
    await removeTempDir(cacheDir);
  });

  it("keeps a real live call movable and hideable", async () => {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    try {
      await loadGallery(page, base + "&active=other");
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
    await loadGallery(page, `${base}&skin=${skin}&locale=${locale}`);

    const before = await page.evaluate(geometry);
    await page.locator('[data-ui-movable="focusPins"]').first().click({ button: "right" });
    await page.locator("[data-ui-customize-menu-action]").click();
    await page.locator("[data-ui-customize-toolbar]").waitFor();
    expect(await page.locator("[data-ui-customize-restore]").count()).toBe(hidden);
    return before;
  }

  async function waitForOverlay(page: Page) {
    await page.waitForFunction(() => {
      const stack = document.querySelector<HTMLElement>("[data-ui-customize-chrome]")!;
      // The stack can stay at its cap while the trays inside it resize.
      // Wait for their transitions even when no screenshot finishes them.
      if (stack.getAnimations({ subtree: true }).some(animation => animation instanceof CSSTransition)) return false;
      return stack.offsetHeight > 0;
    });
  }

  it("moves the trays away from a covered message action and lets the person hide it", async () => {
    const page = await browser.newPage({ viewport: { width: 760, height: 520 }, reducedMotion: "reduce" });
    try {
      await openCustomize(page, 7, "light", "en");
      await page.locator("[data-ui-customize-chrome] summary").click();
      await waitForOverlay(page);
      const actions = page.locator("[data-transcript-viewport] [data-ui-movable-hide]");
      const index = await actions.evaluateAll(nodes => nodes.findIndex(node => {
        const r = node.getBoundingClientRect();
        return r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("[data-ui-customize-chrome]");
      }));
      expect(index).toBeGreaterThanOrEqual(0);
      const action = actions.nth(index);
      const id = await action.getAttribute("data-ui-movable-hide");
      await page.locator("[data-ui-customize-move]").click();
      await action.click({ timeout: 5000 });
      expect(await page.locator(`[data-ui-customize-restore="${id}"]`).count()).toBe(1);
    } finally {
      await page.close();
    }
  });

  for (const [width, height] of [[760, 520], [900, 600]] as const) {
    it(`${width}x${height} shows Restore and Save without scrolling`, async () => {
      for (const theme of ["dark", "light"]) {
        const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
        try {
          await openCustomize(page, 7, theme, "en");
          for (const state of ["closed", "open"]) {
            if (state === "open") await page.locator("[data-ui-customize-chrome] summary").click();
            await waitForOverlay(page);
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
            expect.soft(box.bottom, name).toBeLessThanOrEqual(box.bar);
            expect.soft(box.height, name).toBeLessThanOrEqual(height * 0.4);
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
              await waitForOverlay(page);
              const name = [width + "x" + height, locale, theme, hidden, state].join("-");
              if (out) await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
              const box = await page.evaluate(geometry);
              expect.soft(box.frames, name).toEqual(before.frames);
              if (out) console.log(name, before.conversation, JSON.stringify(box));
              expect.soft(box.conversation, name).toBeGreaterThanOrEqual(before.conversation / 2);
              expect.soft(box.conversation, name).toBeGreaterThanOrEqual(0);
              expect.soft(box.height, name).toBeLessThanOrEqual(height * 0.4);
              expect.soft(box.bottom, name).toBeLessThanOrEqual(box.bar);
              expect.soft(box.bottom, name).toBeLessThanOrEqual(box.account);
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

  for (const width of [768, 390]) {
    it(`keeps a long under-row on one line at ${width} with seven hidden items`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
      try {
        await page.addInitScript(zones => {
          localStorage.setItem("sagax.uiLayout.v1", JSON.stringify({ version: 1, zones }));
        }, seven);
        await loadGallery(page, base + "&layout=claude&longName");
        await nextPaint(page);
        if (out) await page.screenshot({ path: join(out, `under-row-${width}-before.png`), animations: "disabled" });
        const row = page.locator("[data-composer-under-row]");
        const before = await page.evaluate(geometry);
        const bounds = await row.boundingBox();
        await page.locator('[data-ui-movable="plus"]').first().click({ button: "right" });
        await page.locator("[data-ui-customize-menu-action]").click();
        await waitForOverlay(page);
        if (out) await page.screenshot({ path: join(out, `under-row-${width}.png`), animations: "disabled" });
        expect(await row.boundingBox()).toEqual(bounds);
        expect((await page.evaluate(geometry)).frames).toEqual(before.frames);
        await row.locator('[data-ui-movable-hide="bot"]').click({ timeout: 4000 });
        await page.locator('[data-ui-customize-restore="bot"]').click({ timeout: 4000 });
        await page.locator("[data-ui-customize-cancel]").click();
        expect(await row.boundingBox()).toEqual(bounds);
        expect((await page.evaluate(geometry)).frames).toEqual(before.frames);
      } finally {
        await page.close();
      }
    }, 60000);
  }

  it("leaves the home greeting above the editor uncovered", async () => {
    const page = await browser.newPage({ viewport: { width: 768, height: 844 }, reducedMotion: "reduce" });
    try {
      await loadGallery(page, base + "&layout=claude&greeting");
      await page.locator('[data-ui-movable="plus"]').first().click({ button: "right" });
      await page.locator("[data-ui-customize-menu-action]").click();
      await waitForOverlay(page);
      const greeting = await page.locator("[data-greeting-home]").boundingBox();
      const trays = await page.locator("[data-ui-customize-chrome]").boundingBox();
      if (out) await page.screenshot({ path: join(out, "home.png"), animations: "disabled" });
      expect(greeting!.y + greeting!.height).toBeLessThanOrEqual(trays!.y);
      const drop = await page.locator('[data-composer-drop="above"]').boundingBox();
      expect(drop!.y + drop!.height).toBeLessThanOrEqual(greeting!.y);
    } finally {
      await page.close();
    }
  }, 60000);

  async function exerciseHide(page: Page) {
    const detached = await page.locator("[data-composer-box] .ui-movable, [data-composer-under-row] .ui-movable")
      .evaluateAll(pills => pills.filter(pill => {
        const box = pill.getBoundingClientRect();
        return [...pill.querySelectorAll(":scope > [data-ui-movable-handle], :scope > [data-ui-movable-hide]")].some(node => {
          const r = node.getBoundingClientRect();
          return r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom;
        });
      }).map(pill => pill.getAttribute("data-ui-movable")));
    expect(detached).toEqual([]);
    const actions = page.locator("[data-ui-movable-hide]").filter({ visible: true });
    const items = await actions.evaluateAll(nodes => nodes.map(node => ({
      id: node.getAttribute("data-ui-movable-hide")!,
      zone: node.closest("[data-ui-zone]")!.getAttribute("data-ui-zone")!,
      drawer: !!node.closest('[data-sidebar-layout="drawer"]'),
    })));
    const clicked: string[] = [];
    for (const drawer of [false, true]) {
      const group = items.filter(item => item.drawer === drawer);
      const seen = new Map<string, number>();
      for (const { zone, id } of group) {
        if (drawer) {
          await page.locator("[data-drawer-button]").click();
          await page.locator("[data-drawer-scrim]").waitFor();
          expect(await page.locator("[data-ui-customize-toolbar]").isVisible()).toBe(false);
        }
        const key = zone + "/" + id;
        const index = seen.get(key) ?? 0;
        seen.set(key, index + 1);
        const hide = page.locator(`[data-ui-zone="${zone}"][data-ui-movable="${id}"] [data-ui-movable-hide="${id}"]`)
          .filter({ visible: true }).nth(index);
        await hide.scrollIntoViewIfNeeded();
        const covered = await hide.evaluate(node => {
          const r = node.getBoundingClientRect();
          return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("[data-ui-customize-chrome]");
        });
        if (covered) await page.locator("[data-ui-customize-move]").click();
        const restore = page.locator(`[data-ui-customize-restore="${id}"]`);
        const count = await restore.count();
        await hide.click();
        expect(await restore.count(), key).toBe(count + 1);
        if (drawer) {
          const scrim = page.locator("[data-drawer-scrim]");
          const bounds = await scrim.boundingBox();
          await scrim.click({ position: { x: bounds!.width - 8, y: bounds!.height / 2 } });
        }
        await restore.last().click();
        expect(await restore.count(), key).toBe(count);
        await hide.waitFor();
        clicked.push(key);
      }
    }
    expect(clicked).toContain("composerBar/plus");
    expect(clicked).toContain("conversationHeader/focusPins");
    return clicked;
  }

  for (const layout of ["sagax", "grok", "claude", "dots"]) {
    for (const width of full ? [1440, 1024, 768, 390] : [1440, 390]) {
      it(`clicks every Hide action: ${layout} ${width}`, async () => {
        const height = width === 390 ? 844 : width === 1440 ? 900 : 768;
        for (const draft of ["", "First line\nSecond line\nThird line"]) {
          const name = [layout, width, draft ? "draft" : "empty"].join("-");
          const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
          page.setDefaultTimeout(15000);
          try {
            await loadGallery(page, `${base}&layout=${layout}`);
            const input = page.locator('[data-composer-box] textarea:not([aria-hidden])');
            if (draft) {
              const empty = await input.evaluate(node => node.clientHeight);
              await input.fill(draft);
              // MentionTextarea applies the sizing probe's height on the
              // frame after ResizeObserver reports the extra lines.
              await page.waitForFunction(height =>
                document.querySelector("[data-composer-box] textarea:not([aria-hidden])")!.clientHeight > height, empty);
            }
            await nextPaint(page);
            const before = await page.evaluate(geometry);
            expect(before.frames.messages.length).toBeGreaterThan(0);
            const enter = async () => {
              await page.locator('[data-ui-movable="plus"]').first().click({ button: "right" });
              await page.locator("[data-ui-customize-menu-action]").click();
              await waitForOverlay(page);
            };
            await enter();
            const after = await page.evaluate(geometry);
            expect.soft(after.frames, name).toEqual(before.frames);
            expect.soft(after.firstMessageClearance, name).toBeGreaterThanOrEqual(0);
            await page.locator("[data-ui-customize-cancel]").click();
            const exit = await page.evaluate(geometry);
            expect.soft(exit.frames, name).toEqual(before.frames);
            expect(await input.inputValue()).toBe(draft);
            await enter();
            if (!draft) {
              // Start on the glyph itself. A draggable parent alone does not
              // prove that a person can grab the visible handle.
              const grip = page.locator('[data-composer-box] [data-composer-movable="usage"] [data-ui-movable-handle]');
              const above = page.locator('[data-composer-drop="above"]');
              await grip.dragTo(above);
              await above.locator('[data-ui-movable="usage"]').waitFor();
              await page.locator("[data-ui-customize-cancel]").click();
              await enter();
            }
            const clicked = await exerciseHide(page);
            if (out) writeFileSync(join(out, name + ".json"), JSON.stringify({ before, after, exit, clicked }));
          } finally {
            await page.close();
          }
        }
      }, 120000);
    }
  }

  for (const layout of ["sagax", "grok", "claude", "dots"]) {
    for (const locale of full ? ["en", "fr"] : ["fr"]) for (const theme of full ? ["light", "dark"] : ["dark"]) {
      it(`keeps the app still through entry and exit: ${layout} ${locale} ${theme}`, async () => {
        const skin = theme === "dark" ? "pulsatrix" : "pulsatrix-light";
        // Start at the target width so the previous breakpoint cannot
        // supply the baseline while the header is still reflowing.
        for (const [width, height] of full ? [[1440, 900], [1280, 800], [1024, 768], [768, 768], [390, 844]] : [[1440, 900], [768, 768], [390, 844]]) {
          const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
          try {
            await loadGallery(page, `${base}&layout=${layout}&skin=${skin}&locale=${locale}`);
            const name = [layout, width, locale, theme].join("-");
            const snapshot = async (state: string) => {
              await nextPaint(page);
              if (out && state !== "exit") await page.screenshot({ path: join(out, name + "-" + state + ".png"), animations: "disabled" });
              return page.evaluate(geometry);
            };
            const before = await snapshot("before");
            await page.locator('[data-ui-movable="focusPins"], [data-ui-movable="plus"]').filter({ visible: true }).first().click({ button: "right" });
            await page.locator("[data-ui-customize-menu-action]").click();
            await waitForOverlay(page);
            const after = await snapshot("after");
            expect.soft(after.frames, name).toEqual(before.frames);
            expect.soft(after.firstMessageClearance, name).toBeGreaterThanOrEqual(0);
            expect.soft(after.height, name).toBeLessThanOrEqual(height * 0.4);
            expect.soft(after.bottom, name).toBeLessThanOrEqual(Math.min(after.bar, after.account));
            const move = page.locator("[data-ui-customize-move]");
            const save = page.locator("[data-ui-customize-save]");
            const covered = await save.boundingBox();
            await move.click();
            expect(await page.evaluate(({ x, y, width, height }) =>
              document.elementFromPoint(x + width / 2, y + height / 2)?.closest("[data-ui-customize-chrome]") === null,
            covered!)).toBe(true);
            await move.click();
            await page.locator("[data-ui-customize-cancel]").click();
            const exit = await snapshot("exit");
            expect.soft(exit.frames, name).toEqual(before.frames);
            if (out) writeFileSync(join(out, name + ".json"), JSON.stringify({ before, after, exit }));
          } finally {
            await page.close();
          }
        }
      }, 120000);
    }
  }
});
