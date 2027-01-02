// The app's one tooltip (#11696, src/lib/tip-layer.ts) in a real browser: its
// delay and hand-over, the keyboard, a dialog's top layer, the window's edges
// at each text size, and the accessible names and descriptions while a title
// is taken, which a stand-in for the DOM has no answer for.
//
// Needs a Chromium for Playwright, found as composer-one-row-ui.e2e.test.ts
// finds it; SAGAX_UI_E2E=1 makes a missing browser a failure.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";
import { ensureUiBrowser, installedChrome } from "./control-omb-ui.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || installedChrome() || (() => {
  try { const cached = chromium.executablePath(); return existsSync(cached) ? cached : ""; } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping tip-layer ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

const TIP = "[data-app-tip][data-open]";

suite("the app's tooltip", () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "tip-layer-e2e-"));
  let gallery: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    gallery = await createServer({ root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
    await gallery.listen();
    const address = gallery.httpServer!.address();
    base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/src/gallery/tips.html?lang=en`;
    const chrome = executablePath || (await ensureUiBrowser()).chrome;
    browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}) });
    const warm = await browser.newPage();
    warm.setDefaultTimeout(300_000);
    await warm.goto(base, { waitUntil: "load" });
    await warm.waitForSelector("#one").catch(async () => {
      await warm.goto(base, { waitUntil: "load" });
      await warm.waitForSelector("#one");
    });
    await warm.close();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await gallery?.close();
    await removeTempDir(cacheDir);
  }, 120_000);

  async function open(query = "", options: BrowserContextOptions = {}): Promise<Page> {
    const context = await browser!.newContext({ viewport: { width: 1000, height: 700 }, ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    await page.goto(`${base}&${query}`, { waitUntil: "load" });
    await page.waitForSelector("#one");
    await page.evaluate(() => document.fonts.ready);
    // when the pointer or the focus reached a control, and when a tooltip was drawn
    await page.evaluate(() => {
      const log: { what: string; at: number }[] = [];
      Object.assign(window, { tipLog: log });
      document.addEventListener("pointerover", (event) => log.push({ what: `over ${(event.target as Element).closest("[id]")?.id}`, at: performance.now() }), true);
      new MutationObserver(() => {
        const tip = document.querySelector<HTMLElement>("[data-app-tip]");
        const text = tip?.hasAttribute("data-open") ? tip.firstElementChild!.textContent! : "";
        if (log.findLast((entry) => entry.what.startsWith("tip "))?.what !== `tip ${text}`) log.push({ what: `tip ${text}`, at: performance.now() });
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-open"] });
    });
    return page;
  }
  const waited = (page: Page, id: string, text: string) => page.evaluate(([from, to]) => {
    const log = (window as unknown as { tipLog: { what: string; at: number }[] }).tipLog;
    return log.findLast((entry) => entry.what === to)!.at - log.findLast((entry) => entry.what === from)!.at;
  }, [`over ${id}`, `tip ${text}`] as const);
  const settled = (page: Page) => page.waitForTimeout(500);
  const shownText = async (page: Page) => ((await page.locator(TIP).count()) ? page.locator(`${TIP} > span`).textContent() : null);
  const away = async (page: Page) => { await page.mouse.move(500, 690); await settled(page); };

  it("shows after 300 ms, then at once on the neighbour, and waits again after a pause", async () => {
    const page = await open();
    await page.hover("#one");
    await page.waitForSelector(TIP);
    const first = await waited(page, "one", "Attach a file");
    expect(first).toBeGreaterThanOrEqual(299);
    expect(first).toBeLessThan(450);
    await page.hover("#two");
    await page.waitForFunction(() => document.querySelector("[data-app-tip] > span")?.textContent === "Record a note");
    expect(await waited(page, "two", "Record a note")).toBeLessThan(60);
    await away(page);
    expect(await shownText(page)).toBeNull();
    await page.hover("#one");
    await page.waitForSelector(TIP);
    expect(await waited(page, "one", "Attach a file")).toBeGreaterThanOrEqual(299);
    await page.context().close();
  }, 120_000);

  it("takes the browser's own away meanwhile and gives the title back", async () => {
    const page = await open();
    await page.hover("#one");
    await page.waitForSelector(TIP);
    expect(await page.getAttribute("#one", "title")).toBe("");
    expect(await page.getByRole("button", { name: "Attach a file" }).count()).toBe(1);
    await away(page);
    expect(await page.evaluate(() => document.getElementById("one")!.outerHTML.match(/ (title|aria-[a-z]+)="[^"]*"/g)!.slice(0, 1))).toEqual([' title="Attach a file"']);
    expect(await page.getAttribute("#one", "aria-label")).toBeNull();
    await page.context().close();
  }, 120_000);

  it("keeps every control's role, name and description for screen readers while its title is taken", async () => {
    const page = await open();
    const session = await page.context().newCDPSession(page);
    const read = async () => {
      const { root: doc } = await session.send("DOM.getDocument");
      const ids = await page.$$eval("[data-cases] [title]", (nodes) => nodes.map((node) => node.id));
      const all: Record<string, string> = {};
      for (const id of ids) {
        const { nodeId } = await session.send("DOM.querySelector", { nodeId: doc.nodeId, selector: `#${id}` });
        const { nodes } = await session.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
        const node = nodes[0]!;
        all[id] = [node.ignored, node.role?.value, node.name?.value ?? "", node.description?.value ?? ""].join(" | ");
      }
      return all;
    };
    const before = await read();
    await page.evaluate(() => (window as unknown as { holdEveryTitle: () => void }).holdEveryTitle());
    expect(Object.keys(before).length).toBeGreaterThan(20);
    expect(await read()).toEqual(before);
    await page.context().close();
  }, 120_000);

  for (const [label, html] of [
    ["multiline draft", '<div data-composer-box><textarea style="display:block;height:120px;width:300px">First\nSecond\nThird</textarea><button title="Attach">+</button></div>'],
    ["note under a draft", '<div data-composer-dock><div data-composer-box><textarea style="display:block;height:120px;width:300px">Draft</textarea></div><div data-composer-under-row><span title="Check the answer">Ada</span></div></div>'],
    ["live computer", '<button title="Enable keyboard and pointer input">Take control</button><div data-native-view-host style="height:260px"></div>'],
    ["coding reply", '<div data-coding-pane><div data-chat-bubble title="Monday">Hello</div><div data-chat-bubble>Next line</div></div>'],
    ["chart preview", '<button title="Preview chart"><img alt="Chart" width="320" height="300"></button>'],
    ["tall parent", '<div title="Monday" style="height:200px;overflow:auto"><span title="Report">Report</span></div>'],
    ["growing message", '<div data-chat-bubble title="Monday">Hello</div>'],
  ] as const) {
    it(`keeps the tooltip off the ${label} (#11741)`, async () => {
      const page = await open();
      try {
        await page.evaluate((markup) => {
          const box = document.createElement("div");
          box.style.cssText = "position:fixed;left:350px;bottom:80px;width:340px;background:white;z-index:100";
          if (markup.includes("textarea")) box.style.bottom = "12px";
          box.innerHTML = markup;
          box.id = "sample";
          document.body.append(box);
        }, html);
        await page.locator("#sample [title]").last().hover();
        await settled(page);
        if (label === "growing message") {
          expect(await shownText(page)).toBe("Monday");
          await page.locator("#sample [data-chat-bubble]").evaluate((node) => { node.style.height = "220px"; });
          await settled(page);
        }
        if (label === "tall parent" || label === "growing message") expect(await shownText(page)).toBeNull();
        else {
          const tip = await page.locator(TIP).isVisible() ? await page.locator(TIP).boundingBox() : null;
          const target = await page.locator("#sample textarea, #sample [data-native-view-host], #sample img, #sample [data-chat-bubble]:last-child").boundingBox();
          expect(target).not.toBeNull();
          if (label !== "coding reply") expect(tip).not.toBeNull();
          if (tip && target) expect(tip.y + tip.height <= target.y || tip.y >= target.y + target.height).toBe(true);
        }
      } finally { await page.context().close(); }
    }, 60_000);
  }

  it("says nothing the control already shows, and the whole text of a cut one", async () => {
    const page = await open();
    const cases: [string, string | null][] = [
      ["same", null], ["inside", null], ["lines", null], ["name", "Open the panel"], ["cut", "Quarterly network inventory"], ["part", "On"],
      ["text", "Sends it now, without a check"], ["hidden-text", "Close the panel"], ["disabled", "Waiting for the computer"], ["plain", "July 4, 2026, 10:12"],
    ];
    for (const [id, text] of cases) {
      await page.locator(`#${id}`).hover({ force: true });
      await settled(page);
      expect([id, await shownText(page)]).toEqual([id, text]);
      await away(page);
    }
    await page.context().close();
  }, 120_000);

  it("follows the keyboard, and Escape, a press or a scroll hides it", async () => {
    const page = await open();
    await page.focus("#bottom-right");
    await page.keyboard.press("Tab");
    await settled(page);
    expect(await shownText(page)).toBe("Attach a file");
    await page.keyboard.press("Tab");
    await page.waitForFunction(() => document.querySelector("[data-app-tip] > span")?.textContent === "Record a note", null, { timeout: 200 });
    await page.keyboard.press("Escape");
    await settled(page);
    expect(await shownText(page)).toBeNull();
    // a focus the pointer gave shows nothing of its own
    await page.click("#three");
    await settled(page);
    expect(await shownText(page)).toBeNull();
    await away(page);
    await page.hover("#three");
    await page.waitForSelector(TIP);
    expect(await page.locator(`${TIP} > kbd`).textContent()).toMatch(/B$/);
    await page.mouse.down();
    await settled(page);
    expect(await shownText(page)).toBeNull();
    await page.mouse.up();
    await away(page);
    await page.hover("#scrolled");
    await page.waitForSelector(TIP);
    await page.mouse.wheel(0, 20);
    await settled(page);
    expect(await shownText(page)).toBeNull();
    await page.context().close();
  }, 120_000);

  it("follows a title that changes and goes with its control", async () => {
    const page = await open();
    await page.hover("#toggle");
    await page.waitForSelector(TIP);
    await page.evaluate(() => document.getElementById("toggle")!.click());
    await page.waitForFunction(() => document.querySelector("[data-app-tip] > span")?.textContent === "Unpin");
    expect([await page.getAttribute("#toggle", "title"), await page.getAttribute("#toggle", "aria-label")]).toEqual(["", "Unpin"]);
    await away(page);
    expect([await page.getAttribute("#toggle", "title"), await page.getAttribute("#toggle", "aria-label")]).toEqual(["Unpin", null]);
    await page.hover("#leaves");
    await page.waitForSelector(TIP);
    await page.evaluate(() => document.getElementById("drop")!.click());
    await settled(page);
    expect(await shownText(page)).toBeNull();
    await page.context().close();
  }, 120_000);

  it("leaves a control to its own card or open menu, and goes beside a menu's rows", async () => {
    const page = await open();
    await page.hover("#card");
    await page.waitForSelector("[data-copy-link]");
    await settled(page);
    expect([await shownText(page), await page.getAttribute("#card", "title")]).toEqual([null, ""]);
    await away(page);
    await page.click("#menu-button");
    await away(page);
    await page.hover("#menu-button");
    await settled(page);
    expect(await shownText(page)).toBeNull();
    await page.hover("#item");
    await page.waitForSelector(TIP);
    const [tip, menu] = await Promise.all([page.locator(TIP).boundingBox(), page.locator('[role="menu"]').boundingBox()]);
    expect(tip!.x).toBeGreaterThanOrEqual(menu!.x + menu!.width);
    await page.click("#menu-button");
    await away(page);
    // a small control of a sidebar row: beside the column, never over the next row
    await page.hover("#first-row");
    await page.waitForSelector(TIP);
    const [next, column] = await Promise.all([page.locator(TIP).boundingBox(), page.locator("aside").boundingBox()]);
    expect(next!.x).toBeGreaterThanOrEqual(column!.x + column!.width);
    await page.context().close();
  }, 120_000);

  it("stands over a modal dialog", async () => {
    const page = await open();
    await page.click("#open-dialog");
    await page.hover("#in-dialog");
    await page.waitForSelector(TIP);
    expect(await shownText(page)).toBe("In the dialog");
    // a point of the tooltip inside the dialog's box is painted by the tooltip:
    // a modal makes the rest of the page inert, so a hit test cannot tell
    const [tip, dialog] = await Promise.all([page.locator(TIP).boundingBox(), page.locator("dialog").boundingBox()]);
    expect(tip!.y).toBeGreaterThan(dialog!.y);
    expect(tip!.y + tip!.height).toBeLessThan(dialog!.y + dialog!.height);
    await page.waitForTimeout(200);
    const clip = { x: Math.max(tip!.x, dialog!.x), y: tip!.y, width: tip!.width / 2, height: tip!.height };
    const drawn = await page.screenshot({ clip });
    await page.evaluate(() => { document.querySelector<HTMLElement>("[data-app-tip]")!.style.visibility = "hidden"; });
    expect((await page.screenshot({ clip })).equals(drawn)).toBe(false);
    // Escape still does its usual job
    await page.keyboard.press("Escape");
    await settled(page);
    expect(await shownText(page)).not.toBe("In the dialog");
    expect(await page.locator("dialog[open]").count()).toBe(0);
    await page.context().close();
  }, 120_000);

  it("stands by the pointer over a large control, and never takes the window's drag area", async () => {
    const page = await open();
    const box = (await page.locator("#tall").boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + 4);
    await page.mouse.move(box.x + 300, box.y + 60, { steps: 4 });
    await page.waitForSelector(TIP);
    const tip = (await page.locator(TIP).boundingBox())!;
    expect(Math.abs(tip.x + tip.width / 2 - (box.x + 300))).toBeLessThan(4);
    expect(tip.y - (box.y + 60)).toBeGreaterThan(0);
    expect(tip.y - (box.y + 60)).toBeLessThan(40);
    expect(await page.locator(TIP).evaluate((node) => [getComputedStyle(node).getPropertyValue("-webkit-app-region"), getComputedStyle(node).pointerEvents])).toEqual(["none", "none"]);
    await page.context().close();
  }, 120_000);

  it("stays whole inside the window at each text size, both ways of writing", async () => {
    for (const query of ["size=default", "size=large", "size=xlarge", "size=xlarge&dir=rtl"]) {
      for (const viewport of [{ width: 1000, height: 700 }, { width: 320, height: 200 }]) {
        const page = await open(query, { viewport });
        for (const id of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
          await page.hover(`#${id}`, { force: true });
          await page.waitForSelector(TIP);
          await page.waitForTimeout(200);
          const [tip, control] = await Promise.all([page.locator(TIP).boundingBox(), page.locator(`#${id}`).boundingBox()]);
          const where = `${query} ${viewport.width} ${id}`;
          expect(tip!.x, where).toBeGreaterThanOrEqual(7);
          expect(tip!.y, where).toBeGreaterThanOrEqual(7);
          expect(tip!.x + tip!.width, where).toBeLessThanOrEqual(viewport.width - 7);
          expect(tip!.y + tip!.height, where).toBeLessThanOrEqual(viewport.height - 7);
          expect(tip!.y >= control!.y + control!.height || tip!.y + tip!.height <= control!.y, `${where} covers its control`).toBe(true);
          await page.mouse.move(viewport.width / 2, viewport.height / 2);
          await settled(page);
        }
        await page.context().close();
      }
    }
  }, 240_000);

  it("shows nothing under a finger, and does not move under reduced motion", async () => {
    const touch = await open("", { hasTouch: true });
    await touch.tap("#one");
    await settled(touch);
    expect([await shownText(touch), await touch.getAttribute("#one", "title")]).toEqual([null, "Attach a file"]);
    await touch.context().close();
    for (const reducedMotion of ["reduce", "no-preference"] as const) {
      const page = await open("", { reducedMotion });
      await page.evaluate(() => {
        const animate = Element.prototype.animate;
        Object.assign(window, { animated: 0 });
        Element.prototype.animate = function (...args) { (window as unknown as { animated: number }).animated += 1; return animate.apply(this, args); };
      });
      await page.hover("#one");
      await page.waitForSelector(TIP);
      await away(page);
      expect(await page.evaluate(() => (window as unknown as { animated: number }).animated)).toBe(reducedMotion === "reduce" ? 0 : 2);
      await page.context().close();
    }
  }, 120_000);
});
