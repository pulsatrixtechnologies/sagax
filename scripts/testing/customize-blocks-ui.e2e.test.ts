// Customize on the pages made of blocks (#11443), in a real browser: nothing
// moves when the mode opens, sets an element or closes; every element is set by
// mouse, touch and keyboard. Also the ways back of the achievements (#11438,
// #11429) and the drags of the GitHub sync cards (#11467).
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { build, preview, type PreviewServer } from "vite";
import { afterAll, beforeAll, expect, it, describe } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";
import { atRest, serveFiles, type PageFiles } from "./customize-page.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = process.env.SAGAX_CUSTOMIZE_OUT;
const executablePath = process.env.SAGAX_CAPTURE_CHROME;
const chrome = process.platform === "darwin" && !executablePath;
const available = chrome || existsSync(executablePath || chromium.executablePath());
const suite = available || process.env.SAGAX_UI_E2E === "1" ? describe : describe.skip;

const PAGES = {
  project: "projects.html?view=project",
  achievements: "customize-blocks.html?page=achievements",
  sync: "customize-blocks.html?page=sync",
  panel: "desktop-top.html?panel=open",
} as const;
/** The last block each page draws. */
const READY = {
  project: "[data-project-tab]", achievements: "[data-achievement-category]", sync: '[data-ui-movable="syncOptions"]', panel: "[data-bot-panel-buttons] [data-ui-movable]",
} as const;
const LAYOUTS = ["sagax", "grok", "claude", "dots"] as const;
const SIZES = [[1440, 900], [768, 1024], [390, 844]] as const;

/** The place of every element of the page, without what the mode draws over
 * it nor what draws no box: the empty marks of what the page does not draw
 * now, the wrappers a message's tools only wear in the mode (#10747), and the
 * inside of a mascot, which blinks. */
function everything() {
  const own = "[data-ui-customize-chrome], [data-ui-customize-bar], [data-ui-customize-line], [data-ui-customize-menu], [data-ui-movable]:empty, [data-owl] svg *, script, style";
  return [...document.body.querySelectorAll("*")].filter((node) => !node.closest(own) && getComputedStyle(node).display !== "contents").map((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return `${node.tagName} ${node.closest("[data-ui-movable]")?.getAttribute("data-ui-movable") ?? ""} ${[x, y, width, height].map((value) => Math.round(value * 10) / 10)}`;
  });
}

suite("Customize on the pages made of blocks", () => {
  let server: PreviewServer;
  let browser: Browser;
  let base: string;
  let cacheDir: string;
  const files: PageFiles = new Map();
  beforeAll(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), "customize-blocks-"));
    const config = {
      root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error",
      build: { outDir: join(cacheDir, "dist"), minify: false, rollupOptions: { input: ["projects", "customize-blocks", "desktop-top"].map((name) => join(root, `src/gallery/${name}.html`)) } },
    } as const;
    await build(config);
    server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 } });
    base = server.resolvedUrls!.local[0]! + "src/gallery/";
    browser = await chromium.launch({ headless: true, ...(chrome ? { channel: "chrome" } : { executablePath }) });
    if (out) mkdirSync(out, { recursive: true });
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
    await removeTempDir(cacheDir);
  });

  const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
  async function open(name: keyof typeof PAGES, layout: string, [width, height]: readonly [number, number], touch = false): Promise<Page> {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce", hasTouch: touch });
    page.setDefaultTimeout(15_000);
    await serveFiles(page.context(), new URL(base).origin, files);
    await page.goto(`${base}${PAGES[name]}&layout=${layout}&lang=fr`);
    if (name === "sync") await page.locator("[data-sync-entry]").click();
    await page.locator(READY[name]).first().waitFor({ state: "attached" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState("networkidle");
    await atRest(page, everything);
    return page;
  }
  /** Right click on the first element that answers it, as a person does. */
  async function enter(page: Page) {
    const spots = await page.locator("main [data-ui-movable], [data-gallery-blocks] [data-ui-movable], [data-bot-panel-buttons] [data-ui-movable]").evaluateAll((nodes) => nodes.flatMap((node) => {
      const box = node.getBoundingClientRect().width ? node : node.firstElementChild;
      const r = box?.getBoundingClientRect();
      return r?.width && r.top >= 0 && r.top + 8 < innerHeight ? [[r.left + 6, r.top + 6]] : [];
    }));
    for (const [x, y] of spots) {
      await page.mouse.click(x!, y!, { button: "right" });
      if (await page.locator("[data-ui-customize-menu-action]").isVisible()) break;
      await page.keyboard.press("Escape");
    }
    await page.locator("[data-ui-customize-menu-action]").click();
    await page.locator("[data-ui-customize-toolbar]").waitFor();
    await settle(page);
  }
  const bar = (page: Page, id: string) => page.locator(`[data-ui-customize-bar="${id}"]`);
  const block = (page: Page, id: string) => page.locator(`[data-ui-edit][data-ui-movable="${id}"]:not([data-ui-customize-chrome] *) [data-ui-target]`).first();
  const order = (page: Page, ids: readonly string[]) => page.locator("[data-ui-edit]:not([data-ui-customize-chrome] *)").evaluateAll((nodes, ids) =>
    nodes.map((node) => node.getAttribute("data-ui-movable")!).filter((id) => ids.includes(id)), ids);

  for (const name of Object.keys(PAGES) as (keyof typeof PAGES)[]) for (const layout of LAYOUTS) {
    it(`moves nothing on the way in, while setting an element, and on the way out: ${name}, ${layout}`, async () => {
      for (const size of SIZES) {
        const page = await open(name, layout, size);
        const label = `${name}-${layout}-${size[0]}`;
        try {
          const before = await page.evaluate(everything);
          if (out) await page.screenshot({ path: join(out, `${label}-before.png`) });
          await enter(page);
          expect.soft(await page.evaluate(everything), label).toEqual(before);
          if (out) await page.screenshot({ path: join(out, `${label}-mode.png`) });
          await page.locator("[data-ui-customize-cancel]").click();
          await settle(page);
          expect.soft(await page.evaluate(everything), label).toEqual(before);
        } finally {
          await page.close();
        }
      }
    }, 120_000);
  }

  for (const size of SIZES) {
    it(`sets the achievements by touch and brings them back from the area itself: ${size[0]}`, async () => {
      const page = await open("achievements", "sagax", size, true);
      try {
        await enter(page);
        for (const id of ["filters", "recent", "categories"]) {
          await block(page, id).scrollIntoViewIfNeeded();
          // The heading of the block: its rows are elements of their own.
          await block(page, id).tap({ position: { x: 4, y: 4 }, force: true });
          await bar(page, id).locator("[data-ui-movable-hide]").tap();
        }
        await page.locator("[data-ui-customize-save]").tap();
        const back = page.locator("[data-ui-all-hidden=achievementJournal]");
        await back.waitFor();
        if (out) await page.screenshot({ path: join(out, `achievements-all-hidden-${size[0]}.png`) });
        // The keyboard this time: the button, then the first Restore.
        await back.getByRole("button").focus();
        await page.keyboard.press("Enter");
        const restore = page.locator('[data-ui-customize-restore-zone="achievementJournal"]');
        await expect.poll(() => restore.first().evaluate((node) => node === document.activeElement)).toBe(true);
        await page.keyboard.press("Enter");
        await expect.poll(() => restore.count()).toBe(2);
        await page.locator("[data-ui-customize-save]").tap();
        await back.waitFor({ state: "detached" });
      } finally {
        await page.close();
      }
    }, 60_000);

    // #11467
    it(`drags every card of the GitHub sync view from the grip: ${size[0]}`, async () => {
      const page = await open("sync", "sagax", size);
      const pairs = [["syncRepo", "syncList"], ["syncDetail", "syncOptions"]] as const;
      try {
        await enter(page);
        for (const pair of pairs) for (const [from, to] of [pair, [pair[1], pair[0]]] as const) {
          // Start in the order this drag changes.
          const at = await order(page, pair);
          await block(page, from).scrollIntoViewIfNeeded();
          await block(page, from).click({ position: { x: 4, y: 4 } });
          await settle(page);
          // One column: another card stands at that corner, and a second touch selects the block around it.
          if (!(await bar(page, from).isVisible())) await block(page, from).click({ position: { x: 4, y: 4 } });
          await bar(page, from).waitFor();
          await settle(page);
          const grip = (await bar(page, from).locator("[data-ui-customize-grip]").boundingBox())!;
          await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
          await page.mouse.down();
          await page.mouse.move(grip.x + grip.width / 2 + 12, grip.y + grip.height / 2);
          // Near the foot of the window the page goes on by itself: aim again until it holds.
          await expect.poll(async () => {
            const box = (await block(page, to).boundingBox())!;
            await page.mouse.move(box.x + 6, Math.min(Math.max(box.y + 6, 60), size[1] - 40));
            await settle(page);
            return page.locator("[data-ui-customize-line]").isVisible();
          }).toBe(true);
          await page.mouse.up();
          await expect.poll(() => order(page, pair), { message: `${from} on ${to}` }).toEqual([...at].reverse());
        }
      } finally {
        await page.close();
      }
    }, 60_000);
  }

  // #11429
  it("keeps the categories ahead of the results after Customize, and still follows a resize", async () => {
    const page = await open("achievements", "sagax", [1440, 900]);
    try {
      await page.locator("[data-achievement-rail-toggle]").click();
      await page.locator("[data-achievement-rail] [data-page-segment] button").nth(1).click();
      const first = () => page.evaluate(() => {
        const results = document.querySelector("[data-achievement-results]")!;
        const row = document.querySelector("[data-achievement-category]")!;
        return row.compareDocumentPosition(results) & Node.DOCUMENT_POSITION_FOLLOWING ? "categories" : "results";
      });
      await expect.poll(first).toBe("categories");
      await enter(page);
      await page.locator("[data-ui-customize-cancel]").click();
      await settle(page);
      expect(await first()).toBe("categories");
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(first).toBe("results");
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect.poll(first).toBe("categories");
    } finally {
      await page.close();
    }
  }, 60_000);

  it("is set with the keyboard alone, and announces the place", async () => {
    const page = await open("project", "grok", [1440, 900]);
    try {
      await enter(page);
      await page.keyboard.press("Escape");
      await enter(page);
      await block(page, "facts").focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => page.evaluate(() => document.activeElement?.hasAttribute("data-ui-customize-grip"))).toBe(true);
      const before = await order(page, ["identity", "facts", "content"]);
      expect(before).toEqual(["identity", "facts", "content"]);
      await page.keyboard.press("ArrowUp");
      await expect.poll(() => order(page, before)).toEqual(["facts", "identity", "content"]);
      await expect.poll(() => bar(page, "facts").locator("[aria-live]").textContent()).toMatch(/^1 \//);
      await page.keyboard.press("Escape");
      expect(await bar(page, "facts").count()).toBe(0);
      expect(await page.evaluate(() => document.activeElement?.closest("[data-ui-edit]")?.getAttribute("data-ui-movable"))).toBe("facts");
      await page.keyboard.press("Delete");
      await page.locator('[data-ui-customize-restore="facts"]').waitFor();
      await page.keyboard.press("Escape");
      await page.locator("[data-ui-customize-toolbar]").waitFor({ state: "detached" });
    } finally {
      await page.close();
    }
  }, 60_000);
});
