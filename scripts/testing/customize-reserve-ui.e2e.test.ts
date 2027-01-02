// SAGAX_CUSTOMIZE_OUT keeps the gallery views for review.
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator, type Page, type Request } from "playwright";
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
    // What the mode must leave where it was.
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

function expectStill(before: Geometry, after: Geometry, name: string) {
  expect.soft(after.frames, name).toEqual(before.frames);
  expect.soft(after.editor, name).toEqual(before.editor);
}

/** The place of every element of the app. What the mode draws over it is left out, and the
 * wrappers and marks that draw no box. */
function everything() {
  const own = "[data-ui-customize-chrome], [data-ui-customize-bar], [data-ui-customize-line], [data-ui-customize-menu], [data-composer-drop], [data-ui-movable]:empty, script, style";
  return [...document.body.querySelectorAll("*")].filter(node => !node.closest(own) && getComputedStyle(node).display !== "contents").map(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return `${node.tagName} ${[x, y, width, height].map(value => Math.round(value * 10) / 10)}`;
  });
}

/** Touch an element and wait for its bar. */
async function setElement(page: Page, target: Locator, id: string) {
  await target.click({ position: { x: 4, y: 4 }, timeout: 5000 });
  const bar = page.locator(`[data-ui-customize-bar="${id}"]`);
  await bar.waitFor();
  return bar;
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
      expect(await slot.locator("[data-live-chip]").isVisible()).toBe(true);
      const index = () => slot.evaluate(node => Array.from(node.parentElement!.children).indexOf(node));
      const start = await index();
      const bar = await setElement(page, slot.locator("[data-ui-target]"), "liveCall");
      expect(await slot.locator("[data-live-chip]").isVisible()).toBe(true);
      await bar.locator('[data-ui-movable-step="up"]').click();
      expect(await index()).toBeLessThan(start);
      await bar.locator("[data-ui-movable-hide]").click();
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
      const actions = page.locator("[data-transcript-viewport] [data-ui-zone=messageActions] [data-ui-target]");
      const index = await actions.evaluateAll(nodes => nodes.findIndex(node => {
        const r = node.getBoundingClientRect();
        return r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("[data-ui-customize-chrome]");
      }));
      expect(index).toBeGreaterThanOrEqual(0);
      const action = actions.nth(index);
      const id = await action.evaluate(node => node.closest("[data-ui-movable]")!.getAttribute("data-ui-movable")!);
      await page.locator("[data-ui-customize-move]").click();
      await (await setElement(page, action, id)).locator("[data-ui-movable-hide]").click({ timeout: 5000 });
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
              // The plan's two free places show while it is the element being set.
              expect.soft(await page.locator("[data-composer-drop]").count(), name).toBe(0);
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
        expectStill(before, await page.evaluate(geometry), `under-row-${width}`);
        const row = page.locator("[data-composer-under-row]");
        expect(await row.evaluate(node => {
          const box = node.getBoundingClientRect();
          return [...node.querySelectorAll("[data-ui-target]")].filter(pill => {
            const r = pill.getBoundingClientRect();
            return r.left < box.left || r.right > box.right || r.bottom > innerHeight;
          }).length;
        })).toBe(0);
      } finally {
        await page.close();
      }
    }, 60000);
  }

  it("hides a wide title on a held click", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
    try {
      await loadGallery(page, base + "&layout=claude&longName");
      await page.locator('[data-ui-movable="title"] [data-crumb-name]').click({ button: "right" });
      await page.locator("[data-ui-customize-menu-action]").click();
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
          if (how === "escape") {
            // The bar of the element that opened the mode closes first (#11443).
            if (await page.locator("[data-ui-customize-bar]").count()) await page.keyboard.press("Escape");
            await page.locator("[data-ui-customize-bar]").waitFor({ state: "detached" });
            await page.keyboard.press("Escape");
          }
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

  // #11473: the notice moves the top of the pane, not the message read.
  for (const [layout, width, height] of [["claude", 1440, 900], ["sagax", 1440, 900], ["sagax", 390, 844], ["claude", 390, 844]] as const) {
    it(`keeps the message read when a notice comes or goes in the mode: ${layout} ${width}`, async () => {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
      try {
        await loadGallery(page, `${base}&layout=${layout}&skin=pulsatrix-light&longThread=40`);
        const { thread, still, enter, rest } = reader(page);
        const notice = page.locator(".chat-banners > *").first();
        for (const offline of [true, false]) {
          await rest(700);
          await enter();
          const read = await thread.evaluate(node => {
            const top = node.getBoundingClientRect().top;
            const row = [...node.querySelectorAll<HTMLElement>("[data-chat-bubble]")].find(row => row.getBoundingClientRect().top > top + 160)!;
            row.id = "read-here";
            return row.getBoundingClientRect().top;
          });
          await page.context().setOffline(offline);
          await notice.waitFor({ state: offline ? "visible" : "detached" });
          await still();
          await page.locator(cancel).click();
          await page.locator("[data-ui-customize-toolbar]").waitFor({ state: "detached" });
          await still();
          const now = await thread.evaluate(node => {
            const row = node.querySelector<HTMLElement>("#read-here")!;
            row.removeAttribute("id");
            return row.getBoundingClientRect().top;
          });
          expect.soft(Math.abs(now - read), offline ? "a notice came" : "the notice left").toBeLessThan(1);
        }
      } finally {
        await page.close();
      }
    }, 60000);
  }

  // #11474: the header keeps its one row, so nothing floats over what stands under it.
  for (const layout of ["sagax", "grok", "claude", "dots"]) {
    for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]] as const) {
      it(`leaves the pinned bar and a notice readable and in reach: ${layout} ${width}`, async () => {
        const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
        try {
          await loadGallery(page, `${base}&layout=${layout}&pin`);
          const { enter } = reader(page);
          await page.context().setOffline(true);
          const rows = page.locator(".chat-banners > *");
          await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(2);
          await nextPaint(page);
          const before = await page.evaluate(everything);
          await enter();
          expect(await page.evaluate(everything)).toEqual(before);
          // The bar that opened with the mode is beside the element pointed at: close it to read the page.
          await page.evaluate(() => document.querySelector<HTMLElement>("[data-ui-customize-grip]")?.focus());
          await page.keyboard.press("Escape");
          const covered = await rows.evaluateAll(nodes => nodes.flatMap(node => [...node.querySelectorAll("button, p, span")]
            .filter(part => part.getClientRects().length && part.textContent!.trim())
            .filter(part => {
              const r = part.getBoundingClientRect();
              const over = document.elementFromPoint(r.x + Math.min(r.width / 2, 40), r.y + r.height / 2);
              return !over || !(node.contains(over));
            }).map(part => part.textContent)));
          expect(covered).toEqual([]);
        } finally {
          await page.close();
        }
      }, 60000);
    }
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
    } finally {
      await page.close();
    }
  }, 60000);

  async function exerciseHide(page: Page) {
    // Every element, once: its bar opens beside it, whole, in the window and off
    // the trays; Hide takes it away and Restore brings it back.
    const items = await page.locator("[data-ui-edit]:not([data-ui-customize-chrome] *)").evaluateAll(nodes => {
      const seen = new Set<string>();
      return nodes.flatMap(node => {
        const box = node.matches("[data-ui-target]") ? node : node.querySelector("[data-ui-target]");
        const id = node.getAttribute("data-ui-movable")!;
        const zone = node.getAttribute("data-ui-zone")!;
        if (!box?.getClientRects().length || seen.has(zone + id)) return [];
        seen.add(zone + id);
        return [{ id, zone, drawer: !!node.closest('[data-sidebar-layout="drawer"]') }];
      });
    });
    const clicked: string[] = [];
    for (const { id, zone, drawer } of items) {
      const key = zone + "/" + id;
      if (drawer) {
        await page.locator("[data-drawer-button]").click();
        await page.locator("[data-drawer-scrim]").waitFor();
        expect(await page.locator("[data-ui-customize-toolbar]").isVisible()).toBe(false);
      }
      const element = page.locator(`[data-ui-zone="${zone}"][data-ui-movable="${id}"][data-ui-edit]`).filter({ visible: true }).first();
      const target = element.locator("[data-ui-target]").or(page.locator(`[data-ui-zone="${zone}"][data-ui-movable="${id}"][data-ui-target]`)).first();
      await target.scrollIntoViewIfNeeded();
      const covered = () => target.evaluate(node => {
        const r = node.getBoundingClientRect();
        return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("[data-ui-customize-chrome]");
      });
      if (await covered()) await page.locator("[data-ui-customize-move]").click();
      const bar = page.locator(`[data-ui-customize-bar="${id}"][data-ui-customize-bar-zone="${zone}"]`);
      // A block holds other elements: a point of its own, or a second touch, selects it.
      const point = await target.evaluate((node, id) => {
        const r = node.getBoundingClientRect();
        for (const y of [3, r.height / 2, r.height - 3]) for (const x of [3, r.width / 2, r.width - 3]) {
          const at = document.elementFromPoint(r.x + x, r.y + y)?.closest("[data-ui-edit]");
          if (at?.getAttribute("data-ui-movable") === id) return { x, y };
        }
        return { x: r.width / 2, y: r.height / 2 };
      }, id);
      await target.click({ position: point, force: true });
      if (!(await bar.isVisible())) {
        await nextPaint(page);
        if (!(await bar.isVisible())) await target.click({ position: point, force: true });
      }
      await bar.waitFor({ timeout: 5000 });
      await nextPaint(page);
      const shown = await bar.evaluate(node => {
        const r = node.getBoundingClientRect();
        const reached = [...node.querySelectorAll("button")].every(button => {
          const b = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        });
        return { reached, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight };
      });
      expect.soft(shown, key).toEqual({ reached: true, inside: true });
      const restore = page.locator(`[data-ui-customize-restore="${id}"][data-ui-customize-restore-zone="${zone}"]`);
      await bar.locator("[data-ui-movable-hide]").click();
      expect(await restore.count(), key).toBe(1);
      if (drawer) {
        const scrim = page.locator("[data-drawer-scrim]");
        const bounds = await scrim.boundingBox();
        await scrim.click({ position: { x: bounds!.width - 8, y: bounds!.height / 2 } });
      }
      await restore.click();
      expect(await restore.count(), key).toBe(0);
      clicked.push(key);
    }
    expect(clicked).toContain("composerBar/plus");
    expect(clicked).toContain("messageActions/more");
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
            expectStill(before, after, name);
            await page.locator("[data-ui-customize-cancel]").click();
            const exit = await page.evaluate(geometry);
            expect.soft(exit, name).toEqual(before);
            expect(await input.inputValue()).toBe(draft);
            await enter();
            if (!draft || !full) {
              // A real drag, from the grip of the bar to the free place above the box.
              const plan = page.locator('[data-composer-box] [data-ui-movable="usage"] [data-ui-target], [data-composer-box] [data-ui-movable="usage"][data-ui-target]').first();
              if (await plan.count()) {
                const bar = await setElement(page, plan, "usage");
                const above = page.locator('[data-composer-drop="above"]');
                await above.waitFor();
                const from = (await bar.locator("[data-ui-customize-grip]").boundingBox())!;
                const to = (await above.boundingBox())!;
                await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
                await page.mouse.down();
                await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
                await page.mouse.up();
                await page.locator('[data-composer-above-row] [data-ui-movable="usage"]').waitFor();
              }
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
              return { ...(await page.evaluate(geometry)), all: await page.evaluate(everything) };
            };
            // Rows and fonts can still settle after the first paint: start from a page at rest.
            let last = "";
            await expect.poll(async () => {
              const now = (await page.evaluate(everything)).join();
              const same = now === last;
              last = now;
              return same;
            }, { interval: 200 }).toBe(true);
            const before = await snapshot("before");
            await page.locator('[data-ui-movable="focusPins"], [data-ui-movable="plus"]').filter({ visible: true }).first().click({ button: "right" });
            await page.locator("[data-ui-customize-menu-action]").click();
            await waitForOverlay(page);
            const after = await snapshot("after");
            expectStill(before, after, name);
            // Not one element of the app moves on the way in, nor when one is set.
            expect.soft(after.all, name).toEqual(before.all);
            await setElement(page, page.locator('[data-ui-movable="plus"] [data-composer-plus]').first(), "plus");
            expect.soft((await snapshot("set")).all, name).toEqual(before.all);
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
