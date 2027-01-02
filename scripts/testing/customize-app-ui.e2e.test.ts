// Customize in the whole app (#11443, #11438): the built client, a real server
// with the fake engine, a headless Chrome. What the component galleries cannot
// show: the Inbox over the page, the trays beside it, an area with nothing left.
//
// Needs the built client (pnpm exec vite build) and a Chromium for Playwright
// (its own, or SAGAX_CAPTURE_CHROME). Without them it is skipped with a
// notice; SAGAX_UI_E2E=1 makes the missing piece a failure.
// SAGAX_CUSTOMIZE_DIST names another built client, SAGAX_CUSTOMIZE_OUT a folder for captures.
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../control-omb.ts";
import { INTERFACE_LAYOUT_KEY } from "../../src/lib/interface-layout.ts";
import { completionPatch } from "../../src/lib/onboarding.ts";
import { atRest, serveFiles, type PageFiles } from "./browser-page.ts";
import { fixtureApi } from "./preview-fixture.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = process.env.SAGAX_CUSTOMIZE_DIST || join(root, "dist");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const ready = existsSync(join(dist, "index.html")) && Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!ready && !required) console.log("skipping customize-app ui e2e: it needs the built client and a Chromium for Playwright");
const out = process.env.SAGAX_CUSTOMIZE_OUT;
const suite = ready || required ? describe : describe.skip;

type Look = { width?: number; layout?: string; lang?: string; dark?: boolean; motion?: boolean };
const LAYOUTS = ["sagax", "grok", "claude", "dots"] as const;
/** What the outline stands on: the element's own box, or what it holds. */
const composerElement = (id: string) => [" ", ""].map((inside) => `[data-composer-box] [data-ui-edit][data-ui-movable="${id}"]${inside}[data-ui-target]`).join();
const SUMMARY = "[data-ui-customize-chrome] summary";

suite("Customize in the whole app", () => {
  let fixture: VerificationServer | undefined;
  let browser: Browser | undefined;
  const files: PageFiles = new Map();

  beforeAll(async () => {
    fixture = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
    const url = fixture.info.url;
    const api = fixtureApi(url, { headers: { origin: url } });
    const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
    const { bot } = await cli("new-bot", "--name", "Ada");
    const { project } = await api("POST", `/api/bots/${bot.id}/projects`, { name: "Garden" });
    await api("PATCH", `/api/bots/${bot.id}/projects/${project.id}`, { project: { description: "A sample project", place: { where: "cloud" } } });
    const terms = await api("GET", "/api/me/terms");
    if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
    await api("PUT", "/api/config", completionPatch());
    await cli("send", "--bot", bot.id, "--text", "Hello.");
    await cli("wait", "--bot", bot.id, "--timeout", "60");
    browser = await chromium.launch({ headless: true, executablePath });
    if (out) mkdirSync(out, { recursive: true });
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await fixture?.close();
  }, 60_000);

  const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 200))); }));
  async function inApp(look: Look, run: (page: Page, shot: (name: string) => Promise<void>) => Promise<void>) {
    const { width = 1440, layout = "sagax", lang = "en", dark = false, motion = false } = look;
    const phone = width < 500;
    const context = await browser!.newContext({ viewport: { width, height: phone ? 844 : 900 }, hasTouch: phone, colorScheme: dark ? "dark" : "light", reducedMotion: motion ? "no-preference" : "reduce" });
    try {
      await context.addInitScript(([key, layout, lang]) => {
        if (localStorage.getItem("omb-language")) return;
        localStorage.setItem(key!, layout!);
        localStorage.setItem("omb-language", lang!);
        localStorage.setItem("omb-skin-mode", "auto");
        localStorage.setItem("sagax.projects.v1", "on");
      }, [INTERFACE_LAYOUT_KEY, layout, lang]);
      await serveFiles(context, new URL(fixture!.info.url).origin, files);
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      await page.goto(fixture!.info.url);
      await page.locator("[data-composer-box]").first().waitFor({ timeout: 30_000 });
      await page.locator('[data-chathead-controls] button:visible').first().waitFor();
      // Until the model list is read, the message bar shows the model's raw id and other controls.
      await page.getByText("claude-sonnet-5", { exact: true }).waitFor({ state: "hidden" });
      await settle(page);
      await run(page, async (name) => { if (out) await page.screenshot({ path: join(out, `${name}-${layout}-${width}-${dark ? "dark" : "light"}-${lang}.png`) }); });
    } finally {
      await context.close();
    }
  }
  /** Right click on the first element of `within` that answers it. */
  async function enter(page: Page, within = "[data-composer-box]") {
    const spots = await page.locator(`${within} [data-ui-movable]`).evaluateAll((nodes) => nodes.flatMap((node) => {
      const r = (node.getBoundingClientRect().width ? node : node.firstElementChild)?.getBoundingClientRect();
      return r?.width && r.top >= 0 && r.top < innerHeight - 8 ? [[r.left + 5, r.top + 5]] : [];
    }));
    for (const [x, y] of spots) {
      await page.mouse.click(x!, y!, { button: "right" });
      if (await page.locator("[data-ui-customize-menu-action]").isVisible()) break;
    }
    await page.locator("[data-ui-customize-menu-action]").click();
    await page.locator("[data-ui-customize-toolbar]").waitFor({ state: "attached" });
    await settle(page);
  }
  for (const layout of LAYOUTS) for (const width of [1440, 390]) for (const dark of [false, true]) {
    it(`moves nothing on entry and opens one bar, on the element touched: ${layout}, ${width}${dark ? ", dark" : ""}`, () => inApp({ width, layout, dark }, async (page, shot) => {
      // Outside the mode a tool can wear its id itself, with no wrapper (#10747).
      const boxes = () => page.locator(":is([data-ui-movable], [data-ui-movable] *):is(button, a, input, textarea, h1, h2):not([data-ui-customize-chrome] *)").evaluateAll((nodes) => nodes
        .map((node) => { const r = node.getBoundingClientRect(); return [node.tagName, r.x, r.y, r.width, r.height].map((value) => typeof value === "number" ? Math.round(value) : value).join(); })
        .filter((box) => !box.endsWith(",0,0")));
      const bars = () => page.locator("[data-ui-customize-bar]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-ui-customize-bar")));
      const before = await boxes();
      await shot("before");
      await enter(page);
      expect(await boxes()).toEqual(before);
      // The right click touched one element: no other has controls.
      expect((await bars()).length).toBeLessThanOrEqual(1);
      await page.keyboard.press("Escape");
      await expect.poll(bars).toEqual([]);
      await shot("mode");
      for (const id of ["plus", "voice"]) {
        const element = page.locator(composerElement(id)).first();
        await (width < 500 ? element.tap() : element.click());
        await expect.poll(bars).toEqual([id]);
        await settle(page);
        expect(await boxes()).toEqual(before);
      }
      await shot("touched");
    }), 60_000);
  }

  for (const width of [1440, 390]) {
    it(`moves nothing on the Inbox page: ${width}`, () => inApp({ width }, async (page, shot) => {
      const home = "[data-inbox-page]";
      await page.evaluate(() => { location.hash = "#inbox/page"; });
      await page.locator(`${home} [data-ui-movable="tabs"] button`).first().waitFor();
      const boxes = () => page.locator(`${home} *:not([data-ui-movable])`).evaluateAll((nodes) => nodes.filter((node) => !node.closest("[data-ui-customize-chrome]")).map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [node.tagName, x, y, width, height].join();
      }));
      await atRest(page, () => [...document.querySelectorAll("[data-inbox-page] *")].map((node) => node.getBoundingClientRect().toJSON()));
      const before = await boxes();
      await shot("inbox-page-before");
      await enter(page, home);
      expect(await boxes()).toEqual(before);
      await shot("inbox-page-mode");
    }), 60_000);
  }

  it("eases the bar in, and only fades it with reduced motion", async () => {
    for (const motion of [true, false]) await inApp({ motion }, async (page) => {
      await enter(page);
      await page.locator(composerElement("model")).first().click();
      const bar = page.locator('[data-ui-customize-bar="model"]');
      await bar.waitFor();
      expect(await bar.evaluate((node) => getComputedStyle(node).animationName)).toBe(motion ? "pop-in" : "motion-fade-in");
    });
  }, 60_000);

  const inbox = "[data-inbox-tray]";
  async function openInbox(page: Page) {
    const drawer = page.locator("[data-drawer-button]");
    if (await drawer.isVisible()) await drawer.click();
    await page.locator("[data-sidebar-inbox-bell]").first().click();
    await page.locator(inbox).waitFor();
    await settle(page);
  }
  /** Hide every element of a zone the page draws, each from its bar. */
  async function hideAll(page: Page, zone: string) {
    const edit = `[data-ui-edit][data-ui-zone="${zone}"]:not([data-ui-customize-chrome] *)`;
    const drawn = page.locator(`:is(${edit}[data-ui-target], ${edit} > [data-ui-target]):visible`);
    for (let left = 20; left && await drawn.count(); left -= 1) {
      const target = drawn.first();
      await target.scrollIntoViewIfNeeded();
      await target.focus();
      await page.keyboard.press("Delete");
      await settle(page);
    }
    expect(await drawn.count()).toBe(0);
  }
  /** The area says it is empty; its button brings a block back. */
  async function wayBack(page: Page, zone: string, touch: boolean) {
    const empty = page.locator(`[data-ui-all-hidden="${zone}"]`);
    await empty.waitFor();
    const button = empty.getByRole("button");
    if (touch) await button.tap();
    else { await button.focus(); await page.keyboard.press("Enter"); }
    const restore = page.locator(`[data-ui-customize-restore-zone="${zone}"]`);
    await expect.poll(() => restore.first().evaluate((node) => node === document.activeElement)).toBe(true);
    const before = await restore.count();
    if (touch) await restore.first().tap();
    else await page.keyboard.press("Enter");
    await expect.poll(() => restore.count()).toBe(before - 1);
  }

  for (const width of [1440, 390]) {
    it(`sets the sections of the Inbox that have nothing in them, opened after the mode: ${width}`, () => inApp({ width, lang: "fr" }, async (page, shot) => {
      await enter(page);
      await openInbox(page);
      await page.locator(SUMMARY).click();
      await settle(page);
      expect(await page.locator(inbox).count(), "the Inbox stays open").toBe(1);
      const chip = (id: string) => page.locator(`[data-ui-customize-undrawn] [data-ui-movable="${id}"] > *`);
      // Ahead of the page's own, in view without a scroll.
      for (const id of ["requests", "messages", "work"]) await expect.poll(() => chip(id).evaluate((node) => {
        const r = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(r.left + 20, r.top + r.height / 2));
      }), { message: id }).toBe(true);
      await shot("inbox-empty-sections");
      expect(await page.locator(SUMMARY).textContent()).toContain("Pas affichés ici");
      await chip("messages").click();
      const bar = page.locator('[data-ui-customize-bar="messages"]');
      await bar.locator('[data-ui-movable-step="up"]').click();
      await expect.poll(() => bar.locator("[aria-live]").textContent()).toMatch(/^1 \//);
      await bar.locator("[data-ui-movable-hide]").click();
      await page.locator('[data-ui-customize-restore="messages"][data-ui-customize-restore-zone="inbox"]').waitFor();
      expect(await page.locator(inbox).count()).toBe(1);
    }), 60_000);

    it(`offers a way back in the Inbox with its one drawn section hidden: ${width}`, () => inApp({ width }, async (page, shot) => {
      await openInbox(page);
      await enter(page, inbox);
      expect(await page.locator(inbox).count(), "the Inbox stays open").toBe(1);
      await hideAll(page, "inbox");
      await page.locator("[data-ui-customize-save]").click();
      if (!await page.locator(inbox).count()) await openInbox(page);
      await settle(page);
      await shot("inbox-all-hidden");
      await wayBack(page, "inbox", width < 500);
    }), 60_000);

    it(`offers a way back in the bot panel with everything hidden: ${width}`, () => inApp({ width }, async (page, shot) => {
      // A phone opens it from the bot's name.
      await page.locator(width < 500 ? "[data-bot-header-pill]" : '[data-chathead-controls] [data-ui-movable="botPanel"] button').first().click();
      await page.locator("[data-bot-panel-sections] section").first().waitFor();
      await settle(page);
      expect(await page.locator("[data-ui-all-hidden]:visible").count()).toBe(0);
      await enter(page, "[data-bot-panel-sections]");
      await hideAll(page, "botPanelSections");
      await page.locator("[data-ui-customize-save]").click();
      await settle(page);
      await shot("panel-all-hidden");
      await wayBack(page, "botPanelSections", width < 500);
      await page.locator("[data-ui-customize-save]").click();
      await page.locator("[data-ui-all-hidden]").waitFor({ state: "hidden" });
    }), 90_000);

    for (const layout of LAYOUTS) {
      it(`offers a way back on the project page with everything hidden: ${layout}, ${width}`, () => inApp({ width, layout }, async (page, shot) => {
        const talk = layout === "grok";
        await openProject(page);
        const zone = talk ? "projectPage" : "projectTabs";
        await enter(page, "main");
        await hideAll(page, zone);
        await page.locator("[data-ui-customize-save]").click();
        await settle(page);
        await shot("project-all-hidden");
        await wayBack(page, zone, width < 500);
        if (!talk) return;
        await page.locator("[data-ui-customize-save]").click();
        await page.locator("[data-project-details-toggle]").click();
        await page.locator("[data-project-card-section]").first().waitFor();
        await settle(page);
        await enter(page, "[data-project-details]");
        await hideAll(page, "projectDetails");
        await page.locator("[data-ui-customize-save]").click();
        await settle(page);
        await shot("project-details-all-hidden");
        await wayBack(page, "projectDetails", width < 500);
      }), 90_000);
    }
  }
  async function openProject(page: Page) {
    const drawer = page.locator("[data-drawer-button]");
    if (await drawer.isVisible()) { await drawer.click(); await settle(page); }
    const row = page.locator("[data-sidebar-project-row]").first();
    const places = page.locator('[data-sidebar-place="projects"]');
    await row.or(places).first().waitFor();
    if (await row.count()) await row.click();
    else { await places.click(); await page.locator("[data-project-card]").first().click(); }
    await page.locator("[data-project-page]").waitFor();
    await settle(page);
  }

  for (const layout of LAYOUTS) for (const width of [1440, 900, 768, 390]) {
    it(`shows what the page does not draw as soon as its tray opens: ${layout}, ${width}`, () => inApp({ width, layout, lang: "fr" }, async (page, shot) => {
      await enter(page);
      const chips = page.locator("[data-ui-customize-undrawn] li");
      const count = await chips.count();
      expect(count).toBeGreaterThan(0);
      await page.locator(SUMMARY).click();
      await settle(page);
      await shot("tray");
      const seen = await chips.evaluateAll((nodes) => nodes.filter((node) => {
        const r = node.getBoundingClientRect();
        const box = node.closest("details")!.getBoundingClientRect();
        return r.top >= box.top && r.bottom <= box.bottom + 1;
      }).length);
      expect(seen, `of ${count}`).toBeGreaterThanOrEqual(Math.min(count, 3));
      // The app can still fill in behind the mode: the title always says what the list holds.
      await expect.poll(async () => (await page.locator(SUMMARY).textContent())!.includes(`Pas affichés ici : ${await chips.count()} `)).toBe(true);
      // Opened, each one is a stop of the keyboard with its outline.
      await expect.poll(() => page.locator("[data-ui-customize-undrawn] [data-ui-target]").count().then(async (drawn) => drawn - await chips.count())).toBe(0);
    }), 60_000);
  }

  it("closes the bar on the first Escape after a click, and keeps what was hidden", () => inApp({}, async (page) => {
    await enter(page);
    const element = (id: string) => page.locator(composerElement(id)).first();
    const bar = page.locator("[data-ui-customize-bar]");
    await element("model").click();
    await bar.locator("[data-ui-movable-hide]").click();
    await element("plus").click();
    await expect.poll(() => bar.getAttribute("data-ui-customize-bar")).toBe("plus");
    await page.keyboard.press("Escape");
    await bar.waitFor({ state: "detached" });
    expect(await page.locator("[data-ui-customize-toolbar]").count()).toBe(1);
    expect(await page.locator('[data-ui-customize-restore="model"]').count()).toBe(1);
    await page.keyboard.press("Escape");
    await page.locator("[data-ui-customize-toolbar]").waitFor({ state: "detached" });
  }), 60_000);

  it("leaves the keys it does not use to the page", () => inApp({}, async (page) => {
    await enter(page);
    await page.locator(composerElement("plus")).first().focus();
    await page.evaluate(() => {
      const seen: Record<string, boolean> = {};
      Object.assign(window, { seen });
      // The browser acts on a key nobody prevented; F5 itself would reload the test.
      window.addEventListener("keydown", (event) => { seen[event.key] = event.defaultPrevented; event.preventDefault(); });
      document.addEventListener("keydown", (event) => { seen[event.key] = event.defaultPrevented; }, true);
    });
    for (const key of ["PageDown", "PageUp", "Home", "End", "F5", "ArrowRight"]) await page.keyboard.press(key);
    expect(await page.evaluate(() => (window as unknown as { seen: unknown }).seen)).toEqual({ PageDown: false, PageUp: false, Home: false, End: false, F5: false, ArrowRight: true });
  }), 60_000);

  it("keeps the keyboard in the Hidden list after a Restore, then on Save", () => inApp({}, async (page) => {
    await enter(page);
    for (const id of ["model", "voice"]) {
      await page.locator(composerElement(id)).first().focus();
      await page.keyboard.press("Delete");
      await page.locator(`[data-ui-customize-restore="${id}"]`).waitFor();
      // Hiding hands the focus to the next element a frame later.
      await settle(page);
    }
    await page.locator("[data-ui-customize-restore]").first().focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.activeElement?.hasAttribute("data-ui-customize-restore"))).toBe(true);
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.activeElement?.hasAttribute("data-ui-customize-save"))).toBe(true);
  }), 60_000);

  for (const layout of ["sagax", "grok"]) {
    it(`outlines the chosen tab of the bot panel as the other one: ${layout}`, () => inApp({ layout }, async (page, shot) => {
      await page.locator('[data-chathead-controls] [data-ui-movable="botPanel"] button').click();
      const tabs = page.locator("[role=tab][data-ui-target]");
      await page.locator("[data-bot-panel-sections] section").first().waitFor();
      await enter(page);
      await shot("panel-tabs");
      expect(await tabs.count()).toBeGreaterThan(1);
      for (const tab of await tabs.all()) {
        const box = (await tab.boundingBox())!;
        // Along the top edge, between the round ends: the dashes show as more than one colour.
        const strip = await page.screenshot({ clip: { x: Math.round(box.x) + 16, y: Math.round(box.y), width: Math.round(box.width) - 32, height: 1 } });
        const colours = await page.evaluate(async (data) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: 1 });
          const context = canvas.getContext("2d")!;
          context.drawImage(image, 0, 0);
          const { data: bytes } = context.getImageData(0, 0, image.width, 1);
          return new Set(Array.from({ length: image.width }, (_unused, x) => bytes.slice(x * 4, x * 4 + 3).join())).size;
        }, strip.toString("base64"));
        expect(colours, (await tab.textContent())!).toBeGreaterThan(1);
      }
    }), 60_000);
  }
});
