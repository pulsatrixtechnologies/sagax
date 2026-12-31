// SAGAX_CUSTOMIZE_OUT keeps the gallery views for review.
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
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
// above) takes the whole grid: it needs several minutes on a quiet computer, too long for each push.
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

  const stack = chrome?.getBoundingClientRect();
  const account = frame("[data-icon-rail] > :last-child, [data-sidebar-foot]");
  const editor = frame("[data-composer-box]");
  return {
    // What the mode must leave where it was. A row may rearrange itself
    // inside this frame to seat its grips and Hide buttons.
    frames: { conversation: frame("[data-transcript-viewport]"), column: frame("[data-sidebar]"), account, headerTop: header.y },
    editor,
    conversation: dock.top - header.bottom,
    bar: editor.y,
    account: account.y,
    bottom: stack?.bottom ?? 0,
    height: stack?.height ?? 0,
    clearance: below ? below.getBoundingClientRect().top - rect("[data-composer-backdrop]").bottom : null,
  };
}

type Geometry = ReturnType<typeof geometry>;

// Nothing around the message box moves. The box keeps its foot: it may take
// a second line upward on a narrow column. Only the Claude layout's row under
// the box can need a third line there, more than the window's foot has free.
function expectStill(before: Geometry, after: Geometry, name: string, layout = "sagax", width = 1440) {
  const narrow = width < 1200;
  expect.soft(after.frames, name).toEqual(before.frames);
  expect.soft(after.editor.x, name).toBe(before.editor.x);
  expect.soft(after.editor.width, name).toBe(before.editor.width);
  const grown = after.editor.height - before.editor.height;
  expect.soft(grown, name).toBeGreaterThanOrEqual(0);
  expect.soft(grown, name).toBeLessThanOrEqual(narrow ? 40 : 0);
  const lifted = before.editor.y + before.editor.height - after.editor.y - after.editor.height;
  expect.soft(lifted, name).toBeGreaterThanOrEqual(0);
  expect.soft(lifted, name).toBeLessThanOrEqual(layout === "claude" && width < 1024 ? 40 : 0);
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

  async function openCustomize(page: Page, hidden: number, theme: string, locale: string, extra = "") {
    if (hidden === 7) await page.addInitScript(zones => {
      localStorage.setItem("sagax.uiLayout.v1", JSON.stringify({ version: 1, zones }));
    }, seven);
    const skin = theme === "dark" ? "pulsatrix" : "pulsatrix-light";
    await loadGallery(page, `${base}&skin=${skin}&locale=${locale}${extra}`);

    const before = await page.evaluate(geometry);
    await page.locator('[data-ui-movable="focusPins"], [data-ui-movable="plus"]').filter({ visible: true }).first().click({ button: "right" });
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
        for (const locale of full ? ["en", "fr"] : ["en"]) for (const theme of full ? ["dark", "light"] : ["light"]) {
          const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
          try {
            const before = await openCustomize(page, hidden, theme, locale);
            for (const state of ["closed", "open"]) {
              if (state === "open") await page.locator("[data-ui-customize-chrome] summary").click();
              await waitForOverlay(page);
              const name = [width + "x" + height, locale, theme, hidden, state].join("-");
              if (out) await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
              const box = await page.evaluate(geometry);
              expectStill(before, box, name);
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

  for (const width of [1440, 390]) {
    it(`seats a long bot name under the box at ${width} without cutting a control`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
      try {
        await loadGallery(page, base + "&layout=claude&longName");
        await nextPaint(page);
        const before = await page.evaluate(geometry);
        await page.locator('[data-ui-movable="plus"]').first().click({ button: "right" });
        await page.locator("[data-ui-customize-menu-action]").click();
        await waitForOverlay(page);
        if (out) await page.screenshot({ path: join(out, `under-row-${width}.png`), animations: "disabled" });
        expectStill(before, await page.evaluate(geometry), `under-row-${width}`, "claude", width);
        const row = page.locator("[data-composer-under-row]");
        expect(await row.evaluate(node => {
          const box = node.getBoundingClientRect();
          return [...node.querySelectorAll(".ui-movable")].filter(pill => {
            const r = pill.getBoundingClientRect();
            return r.left < box.left || r.right > box.right || r.bottom > innerHeight;
          }).length;
        })).toBe(0);
      } finally {
        await page.close();
      }
    }, 60000);
  }

  it("hides a wide title on a held click while the mode trembles", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
    try {
      await loadGallery(page, base + "&layout=claude&longName");
      await page.locator('[data-ui-movable="plus"]').first().click({ button: "right" });
      await page.locator("[data-ui-customize-menu-action]").click();
      await page.locator("[data-ui-customize-toolbar]").waitFor();
      const box = await page.locator('[data-ui-movable-hide="title"]').boundingBox();
      await page.mouse.move(box!.x + 6, box!.y + box!.height / 2);
      await nextPaint(page);
      await page.mouse.down();
      await page.waitForTimeout(150);
      await page.mouse.up();
      await page.locator('[data-ui-customize-restore="title"]').waitFor({ timeout: 4000 });
    } finally {
      await page.close();
    }
  }, 60000);

  // With reduced motion nothing else brings a jumped thread back to its end.
  for (const layout of ["sagax", "grok", "claude", "dots"]) {
    it(`keeps the reading place at 390 through five entries and exits: ${layout}`, async () => {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
      try {
        await loadGallery(page, `${base}&layout=${layout}&skin=pulsatrix-light&longThread`);
        const thread = page.locator("[data-transcript-viewport]");
        // At the end, a few lines above it, and in the middle.
        for (const above of [0, 60, 200]) {
          // The wheel event is what tells the thread that its reader left the end.
          await thread.evaluate((node, above) => {
            node.dispatchEvent(new WheelEvent("wheel", { deltaY: above ? -above : 1, bubbles: true }));
            node.scrollTop = node.scrollHeight - node.clientHeight - above;
          }, above);
          await nextPaint(page);
          const gap = () => thread.evaluate(node => Math.round(node.scrollHeight - node.clientHeight - node.scrollTop));
          await expect.poll(gap).toBe(above);
          for (let round = 1; round <= 5; round++) {
            await page.locator('[data-ui-movable="focusPins"], [data-ui-movable="plus"]').filter({ visible: true }).first().click({ button: "right" });
            await page.locator("[data-ui-customize-menu-action]").click();
            await waitForOverlay(page);
            await nextPaint(page);
            await page.locator("[data-ui-customize-cancel]").click();
            await nextPaint(page);
            expect.soft(await gap(), `${layout}, ${above} px above the end, exit ${round}`).toBe(above);
          }
        }
      } finally {
        await page.close();
      }
    }, 60000);
  }

  // A reader of the long thread, and what they do in it.
  function reader(page: Page) {
    const thread = page.locator("[data-transcript-viewport]");
    const scroll = (by: number) => thread.evaluate((node, by) => {
      node.dispatchEvent(new WheelEvent("wheel", { deltaY: by, bubbles: true }));
      node.scrollTop += by;
    }, by);
    // Rows drawn for the first time take their real height a little later.
    const still = async () => {
      let last = "";
      for (let same = 0; same < 4;) {
        await page.waitForTimeout(100);
        const now = await thread.evaluate(node => [node.scrollHeight, node.scrollTop, ...Array.from(node.querySelectorAll("[data-chat-bubble]"), row => row.getBoundingClientRect().top)].join());
        same = now === last ? same + 1 : 0;
        last = now;
      }
    };
    const gap = () => thread.evaluate(node => Math.round(node.scrollHeight - node.clientHeight - node.scrollTop));
    const enter = async () => {
      await page.locator('[data-ui-movable="focusPins"], [data-ui-movable="plus"]').filter({ visible: true }).first().click({ button: "right" });
      await page.locator("[data-ui-customize-menu-action]").click();
      await waitForOverlay(page);
      await still();
    };
    /** Read this far above the end: ask again until the rows drawn on the way hold their height. */
    const rest = (above: number) => expect.poll(async () => {
      const height = await thread.evaluate(node => node.scrollHeight);
      await scroll(1e6);
      await scroll(-above);
      await still();
      return [await gap(), await thread.evaluate(node => node.scrollHeight) - height];
    }, { timeout: 8000 }).toEqual([above, 0]);
    /** What a server does to the conversation (src/gallery/desktop-top.tsx). */
    const drive = (detail: { send?: string; write?: string; find?: { messageId: string; matchText?: string } }) =>
      page.evaluate(detail => { window.dispatchEvent(new CustomEvent("gallery-thread", { detail })); }, detail);
    return { thread, scroll, still, gap, enter, rest, drive };
  }

  // Every reply is taller in the mode, so leaving it shortens all the rows above the reader at once.
  for (const [layout, width, height, motion] of [
    ["claude", 1440, 900, "reduce"], ["claude", 768, 1024, "reduce"], ["claude", 390, 844, "reduce"],
    ["claude", 1440, 900, "no-preference"], ["sagax", 768, 1024, "reduce"],
  ] as const) {
    it(`brings the reader back to the same message: ${layout} ${width} ${motion}`, async () => {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: motion });
      try {
        await loadGallery(page, `${base}&layout=${layout}&skin=pulsatrix-light&longThread=40`);
        const { thread, scroll, still, gap, enter, rest } = reader(page);
        // The first message below the fade at the top, and how far it moved since.
        const mark = () => thread.evaluate(node => {
          const read = [...node.querySelectorAll<HTMLElement>("[data-chat-bubble]")].find(row => row.getBoundingClientRect().bottom > node.getBoundingClientRect().top + 60)!;
          read.dataset.readAt = String(read.getBoundingClientRect().top);
        });
        const moved = () => thread.evaluate(node => {
          const read = [...node.querySelectorAll<HTMLElement>("[data-chat-bubble]")].find(row => row.dataset.readAt !== undefined)!;
          const by = Math.abs(read.getBoundingClientRect().top - Number(read.dataset.readAt));
          delete read.dataset.readAt;
          return by;
        });
        const leave = async (how: string) => {
          if (how === "escape") await page.keyboard.press("Escape");
          else await page.locator(`[data-ui-customize-${how}]`).click();
          await page.locator("[data-ui-customize-toolbar]").waitFor({ state: "detached" });
          await still();
        };
        for (const [above, how] of [[60, "cancel"], [145, "escape"], [700, "save"]] as const) {
          await rest(above);
          await mark();
          await enter();
          await leave(how);
          expect.soft(await moved(), `${above} px above the end, ${how}`).toBeLessThan(2);
          expect.soft(Math.abs(await gap() - above), `${above} px above the end, ${how}`).toBeLessThan(2);
        }
        // Scrolled inside the mode: the place is the one read last.
        await enter();
        await scroll(-300);
        await still();
        await mark();
        await leave("cancel");
        expect.soft(await moved(), "scrolled in the mode").toBeLessThan(2);
      } finally {
        await page.close();
      }
    }, 60000);
  }

  // The kept place gives way to any other move of the thread.
  const cancel = "[data-ui-customize-cancel]";
  const jump = "[data-jump-pill]";
  const goes: Record<string, (page: Page, read: ReturnType<typeof reader>) => Promise<unknown>> = {
    "Jump to latest in the mode": async (page, { still }) => {
      await page.locator(jump).dispatchEvent("click"); // whether the trays leave it in view has its own case
      await still();
      await page.locator(cancel).click();
    },
    "Jump to latest right after the exit": (page) => page.evaluate(([cancel, jump]) => {
      document.querySelector<HTMLElement>(cancel!)!.click();
      document.querySelector<HTMLElement>(jump!)!.click();
    }, [cancel, jump]),
    "Jump to latest 200 ms after the exit": (page) => page.evaluate(([cancel, jump]) => {
      document.querySelector<HTMLElement>(cancel!)!.click();
      return new Promise<void>(done => setTimeout(() => {
        document.querySelector<HTMLElement>(jump!)!.click();
        done();
      }, 200));
    }, [cancel, jump]),
    "a message sent right after the exit": async (page, { drive }) => {
      await page.locator(cancel).click();
      await drive({ send: "And the frames?" });
    },
  };
  for (const [layout, width, height] of [["claude", 1440, 900], ["sagax", 390, 844]] as const) {
    for (const [name, go] of Object.entries(goes)) {
      it(`lets the reader go to the end: ${name}, ${layout} ${width}`, async () => {
        const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
        try {
          await loadGallery(page, `${base}&layout=${layout}&skin=pulsatrix-light&longThread=40`);
          const read = reader(page);
          await read.rest(700);
          await read.enter();
          await go(page, read);
          await page.locator("[data-ui-customize-toolbar]").waitFor({ state: "detached" });
          await read.still();
          expect(await read.gap()).toBeLessThan(2);
        } finally {
          await page.close();
        }
      }, 60000);
    }
  }

  it("keeps the place the reader drags the scrollbar to in the mode", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    try {
      await loadGallery(page, `${base}&layout=claude&skin=pulsatrix-light&longThread=40`);
      const { thread, still, gap, enter, rest } = reader(page);
      await rest(700);
      await enter();
      const pane = (await thread.boundingBox())!;
      await page.mouse.move(pane.x + pane.width - 4, pane.y + pane.height / 2);
      const thumb = page.locator('.overlay-scrollbar-thumb[data-axis="y"][data-visible="true"]');
      const at = (await thumb.boundingBox())!;
      const x = at.x + at.width / 2;
      const y = at.y + at.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 60, { steps: 6 });
      await page.mouse.up();
      await still();
      const top = () => thread.evaluate(node => {
        const read = node.querySelector("[data-read]")
          ?? [...node.querySelectorAll("[data-chat-bubble]")].find(row => row.getBoundingClientRect().bottom > node.getBoundingClientRect().top + 60)!;
        read.setAttribute("data-read", "");
        return read.getBoundingClientRect().top;
      });
      expect(await gap()).toBeGreaterThan(1000);
      const before = await top();
      await page.locator(cancel).click();
      await still();
      expect(Math.abs(await top() - before)).toBeLessThan(2);
    } finally {
      await page.close();
    }
  }, 60000);

  it("stays on a search result opened in the mode or right after it", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    try {
      await loadGallery(page, `${base}&layout=claude&skin=pulsatrix-light&longThread=40`);
      const { still, enter, rest, drive } = reader(page);
      const seen = () => page.locator('[data-mid="long11"] [data-chat-bubble]').evaluate(node => {
        const { top, bottom } = node.getBoundingClientRect();
        return top > 0 && bottom < innerHeight;
      });
      const find = { messageId: "long11", matchText: "Done" };
      await rest(700);
      await enter();
      await drive({ find });
      await still();
      await page.locator(cancel).click();
      await still();
      expect.soft(await seen(), "in the mode").toBe(true);
      await rest(700);
      await enter();
      await page.locator(cancel).click();
      await drive({ find });
      await still();
      expect.soft(await seen(), "right after").toBe(true);
    } finally {
      await page.close();
    }
  }, 60000);

  for (const above of [0, 700]) {
    it(`leaves the mode while a reply is being written, ${above} px above the end`, async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
      try {
        await loadGallery(page, `${base}&layout=claude&skin=pulsatrix-light&longThread=40`);
        const { thread, still, gap, enter, rest, drive } = reader(page);
        let text = "";
        const write = async () => {
          for (let line = 0; line < 12; line++) {
            text += "The next print is framed, and its label is ready for the west wall. ";
            await drive({ write: text });
            await nextPaint(page);
          }
        };
        await rest(above);
        const top = () => page.locator('[data-mid="long33"] [data-chat-bubble]').evaluate(node => node.getBoundingClientRect().top);
        const before = await top();
        await enter();
        await write();
        const height = await thread.evaluate(node => node.scrollHeight);
        await page.locator(cancel).click();
        await write();
        await still();
        expect(await thread.evaluate(node => node.scrollHeight), "the reply grew").not.toBe(height);
        if (above) expect(Math.abs(await top() - before)).toBeLessThan(2);
        else expect(await gap()).toBeLessThan(2);
      } finally {
        await page.close();
      }
    }, 60000);
  }

  it("leaves Jump to latest in view beside the trays", async () => {
    for (const [layout, width, height] of [["claude", 1440, 900], ["sagax", 1440, 900], ["sagax", 390, 844], ["grok", 390, 844]] as const) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
      try {
        await loadGallery(page, `${base}&layout=${layout}&skin=pulsatrix-light&longThread=40`);
        const { enter, rest } = reader(page);
        await rest(700);
        await enter();
        const pill = (await page.locator(jump).boundingBox())!;
        const trays = (await page.locator("[data-ui-customize-chrome]").boundingBox())!;
        expect.soft(trays.y + trays.height, `${layout} ${width}`).toBeLessThanOrEqual(pill.y);
        await page.locator(jump).click({ timeout: 5000 });
      } finally {
        await page.close();
      }
    }
  }, 60000);

  it("keeps the last Hide button inside the narrowest message box", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    try {
      await openCustomize(page, 0, "light", "en");
      await waitForOverlay(page);
      const over = await page.locator("[data-composer-row]").evaluate(row => {
        const edge = row.getBoundingClientRect().right;
        return Math.max(...[...row.querySelectorAll("[data-ui-movable-hide]")].map(node => node.getBoundingClientRect().right - edge));
      });
      expect(over).toBeLessThanOrEqual(0.5);
    } finally {
      await page.close();
    }
  }, 60000);

  // Pulsatrix Blue Light has a navy band. The rows sit on the chat ground, with the page's inks.
  for (const layout of ["sagax", "grok", "dots"]) {
    it(`keeps the header readable on its extra rows: ${layout}`, async () => {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
      try {
        await openCustomize(page, layout === "dots" ? 1 : 0, "light", "en", `&layout=${layout}`);
        await nextPaint(page);
        const low = await page.locator("[data-chat-header-bar][data-title-second-row]").evaluate(bar => {
          const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
          const light = (color: string) => {
            canvas.fillStyle = color;
            canvas.fillRect(0, 0, 1, 1);
            const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map(v => v / 255)
              .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
            return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
          };
          const ground = light(getComputedStyle(bar).backgroundColor);
          return ["pinRail", "threadReturn"].flatMap(id => [...bar.querySelectorAll(`[data-ui-movable="${id}"] > *`)]).map(node => {
            const ink = light(getComputedStyle(node).color);
            return { node: node.outerHTML.slice(0, 80), ratio: (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05) };
          }).filter(item => item.ratio < 4.5);
        });
        expect(low).toEqual([]);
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
    // Each grip and each Hide button has its own place beside the element:
    // never on its icon or text, never on another control.
    const covering = await page.locator(":is([data-composer-box], [data-composer-under-row], [data-chat-header-bar], [data-message-bar]) .ui-movable")
      .evaluateAll(pills => pills.flatMap(pill => {
        const rect = (node: Element) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return getComputedStyle(node).display === "contents" ? range.getBoundingClientRect() : node.getBoundingClientRect();
        };
        const parts = [...pill.children].map(rect).filter(r => r.width > 0);
        const crossed = parts.some((a, i) => parts.slice(i + 1).some(b =>
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
        return crossed ? [pill.getAttribute("data-ui-movable")] : [];
      }));
    expect(covering).toEqual([]);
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
  }

  for (const layout of ["sagax", "grok", "claude", "dots"]) {
    for (const width of full ? [1440, 1024, 768, 390] : [1440, 390]) {
      it(`clicks every Hide action: ${layout} ${width}`, async () => {
        const height = width === 390 ? 844 : width === 1440 ? 900 : 768;
        const long = "First line\nSecond line\nThird line";
        for (const draft of full ? ["", long] : [width === 390 ? long : ""]) {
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
            const enter = async () => {
              await page.locator('[data-ui-movable="plus"]').first().click({ button: "right" });
              await page.locator("[data-ui-customize-menu-action]").click();
              await waitForOverlay(page);
            };
            await enter();
            const after = await page.evaluate(geometry);
            expectStill(before, after, name, layout, width);
            await page.locator("[data-ui-customize-cancel]").click();
            const exit = await page.evaluate(geometry);
            expect.soft(exit, name).toEqual(before);
            expect(await input.inputValue()).toBe(draft);
            await enter();
            if (!draft || !full) {
              // Start on the glyph itself. A draggable parent alone does not
              // prove that a person can grab the visible handle.
              const grip = page.locator('[data-composer-box] [data-composer-movable="usage"] [data-ui-movable-handle]');
              const above = page.locator('[data-composer-drop="above"]');
              await grip.dragTo(above);
              await above.locator('[data-ui-movable="usage"]').waitFor();
              await page.locator("[data-ui-customize-cancel]").click();
              await enter();
            }
            await exerciseHide(page);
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
            expectStill(before, after, name, layout, width);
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
            expect.soft(exit, name).toEqual(before);
          } finally {
            await page.close();
          }
        }
      }, 120000);
    }
  }
});
