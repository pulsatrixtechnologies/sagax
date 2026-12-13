import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MOTION_MS } from "../../src/lib/motion";

const root = fileURLToPath(new URL("../../", import.meta.url));
const executablePath = process.env.SAGAX_CAPTURE_CHROME;
const required = process.env.SAGAX_UI_E2E === "1";
const suite = required || existsSync(executablePath || chromium.executablePath()) ? describe : describe.skip;

suite("composer and record window fluidity in Chrome", () => {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let page: Page;
  let base: string;

  beforeAll(async () => {
    vite = await createServer({
      root,
      envFile: false,
      logLevel: "error",
      server: { host: "127.0.0.1", watch: null, hmr: false },
    });
    await vite.listen(0);
    base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`;
    browser = await chromium.launch({
      headless: true,
      ...(required && !executablePath ? { channel: "chrome" } : { executablePath }),
    });
  }, 60_000);

  beforeEach(async () => {
    page = await browser!.newPage({ viewport: { width: 1440, height: 900 } });
    // The gallery supplies its own API replies. Block any request that escapes it.
    await page.route("**/{api,v1}/**", (route) => route.abort());
  });
  afterEach(async () => { await page?.close(); });
  afterAll(async () => {
    try { await browser?.close(); } finally { await vite?.close(); }
  });

  it("fits native wraps and padding, shrinks, and keeps the mirror on the actual scroll position", async () => {
    const resizeErrors: string[] = [];
    page.on("pageerror", (error) => {
      if (error.message.includes("ResizeObserver loop")) resizeErrors.push(error.message);
    });
    await page.goto(`${base}/src/gallery/composer-grok.html?lang=en`);
    const input = page.locator(".mention-editor textarea:not([aria-hidden])");
    await input.evaluate((field: HTMLTextAreaElement) => {
      const editor = field.closest<HTMLElement>(".mention-editor")!;
      editor.style.fontFamily = "monospace";
      editor.style.flex = "none";
      editor.style.width = "calc(14ch + 8px)";
      field.readOnly = false;
    });
    const measure = () => input.evaluate((field: HTMLTextAreaElement) => ({
      height: field.clientHeight,
      scrollHeight: field.scrollHeight,
      lineHeight: parseFloat(getComputedStyle(field).lineHeight),
    }));

    await input.fill("elephant");
    const single = await measure();
    expect(single.height).toBe(single.lineHeight + 12);
    expect(single.scrollHeight).toBe(single.height);

    // Three native lines fit in 14 characters because words break as units.
    // Dividing the total glyph width by the available width reported two.
    await input.fill("elephant elephant elephant");
    await expect.poll(async () => (await measure()).height).toBe(single.height + 2 * single.lineHeight);
    const wrapped = await measure();
    expect(wrapped.scrollHeight).toBe(wrapped.height);

    await input.fill(Array.from({ length: 9 }, (_, index) => `Line ${index + 1}`).join("\n"));
    await expect.poll(async () => (await measure()).height).toBe(single.height + 5 * single.lineHeight);
    const capped = await measure();
    expect(capped.scrollHeight).toBeGreaterThan(capped.height);
    const end = await input.evaluate((field: HTMLTextAreaElement) => {
      field.scrollTop = field.scrollHeight;
      return field.scrollTop;
    });
    expect(end).toBeGreaterThan(0);
    await expect.poll(() => page.locator(".mention-editor-mirror").evaluate((mirror) => mirror.scrollTop)).toBe(end);

    await input.fill("elephant");
    await expect.poll(measure).toEqual(single);
    expect(resizeErrors).toEqual([]);
  }, 30_000);

  // #7389: on the real conversation, each height change of the message box
  // raised one "ResizeObserver loop completed with undelivered notifications"
  // in the console (one per added line). The probe's ResizeObserver wrote the
  // field's height inside its own callback; the dock's observer saw the same
  // frame change twice, and the second delivery ended as the loop error. The
  // isolated composer page above mounts no dock, so this runs on the real
  // ChatView gallery page, where it fails without the fix.
  it("raises no ResizeObserver loop error when the message box grows a line at a time", async () => {
    // The error is an uncaught window "error" event. Playwright's pageerror
    // never sees it here (the vite client reports the same error itself), so
    // the count is read in the page, where the browser raises it.
    await page.addInitScript(() => {
      (window as Window & { loopErrors?: number }).loopErrors = 0;
      window.addEventListener("error", (event) => {
        if (String(event.message).includes("ResizeObserver loop")) {
          (window as Window & { loopErrors: number }).loopErrors += 1;
        }
      });
    });
    await page.goto(`${base}/src/gallery/page-chat-real.html?lang=en&skin=pulsatrix&ask=1&busy=1`);
    const input = page.locator('.mention-editor textarea:not([aria-hidden="true"])');
    await input.waitFor();
    await input.click();
    const heights: number[] = [];
    for (const more of ["second line", "third line", "fourth line"]) {
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type(more);
      // the field grows on the frame after the key, as in the app
      await page.waitForTimeout(150);
      heights.push(await input.evaluate((field: HTMLTextAreaElement) => field.clientHeight));
    }
    // The box really changed height, so the observer callbacks did run.
    expect(new Set(heights).size).toBeGreaterThan(1);
    // The loop error arrives with the frame that ends the delivery round.
    await page.waitForTimeout(300);
    const loopErrors = await page.evaluate(() => (window as Window & { loopErrors?: number }).loopErrors ?? -1);
    expect(loopErrors).toBe(0);
  }, 30_000);

  it.each(["cold", "warm", "system", "in-app"] as const)("opens a %s record window with the expected motion", async (mode) => {
    await page.emulateMedia({ reducedMotion: mode === "system" ? "reduce" : "no-preference" });
    await page.goto(`${base}/src/gallery/record-window.html?lang=en&scene=ticket`);
    if (mode === "in-app") await page.evaluate(() => { document.documentElement.dataset.reducedMotion = "true"; });
    const reduced = mode === "system" || mode === "in-app";
    const chip = page.locator('[data-record-link="ticket"]').first();
    if (mode === "warm") {
      await chip.hover();
      await page.waitForTimeout(250);
    }
    const source = await chip.boundingBox();
    if (reduced) await page.evaluate(() => {
      // Keep a handle even if the short fade ends before the click returns.
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const animation = animate.apply(this, args);
        if (this.matches("[data-record-card-body], [data-record-card]")) {
          (window as Window & { recordFade?: Animation }).recordFade = animation;
        }
        return animation;
      };
    });
    // The shared transition animates a snapshot. Under reduced motion the
    // record frame itself fades. A cancelled grow must fail this check.
    const measureMotion = async () => (await page.waitForFunction((fade) => {
      const frame = document.querySelector("[data-record-card-body]");
      const animation = fade
        ? (window as Window & { recordFade?: Animation }).recordFade
        : document.getAnimations().find((a) => a.effect instanceof KeyframeEffect &&
            a.effect.pseudoElement?.startsWith("::view-transition-group(morph-surface-record"));
      if (!animation) return false;
      if (fade) delete (window as Window & { recordFade?: Animation }).recordFade;
      const effect = animation.effect as KeyframeEffect;
      const first = effect.getKeyframes()[0]!;
      const origin = new DOMMatrix(first.transform ? String(first.transform) : undefined);
      const result = {
        duration: effect.getComputedTiming().duration,
        x: origin.e, y: origin.f,
        width: parseFloat(String(first.width)), height: parseFloat(String(first.height)),
        transform: first.transform, inert: frame?.closest("[inert]") != null,
      };
      return animation.finished.then(() => result);
    }, reduced, { timeout: 5000 })).jsonValue();
    await chip.click();
    const entrance = await measureMotion();
    if (!entrance) throw new Error("Missing record entrance");
    expect(entrance.duration).toBe(reduced ? MOTION_MS.micro : MOTION_MS.ui);
    if (reduced) {
      expect(entrance.transform).toBeUndefined();
      await expect.poll(() => page.evaluate(() =>
        document.activeElement === document.querySelector("[data-record-card] [data-hover-card-first]"),
      )).toBe(true);
    } else {
      for (const edge of ["x", "y", "width", "height"] as const) {
        expect(Math.abs(entrance[edge] - source![edge])).toBeLessThan(1);
      }
    }
    await page.keyboard.press("Escape");
    const exit = await measureMotion();
    expect(exit && exit.duration).toBe(MOTION_MS.micro);
    if (reduced) expect(exit && exit.inert).toBe(true);
    await page.locator("[data-record-window]").waitFor({ state: "detached" });
  }, 30_000);

  // The map unmounts while the profile is open. Check the browser's actual
  // destination after the chart fits, including a card clipped by its canvas.
  it.each(["visible", "clipped", "missing", "reduced"])("closes a map profile with a %s card", async (mode) => {
    await page.goto(`${base}/src/gallery/team-map.html?morph=bot&lang=en&skin=pulsatrix`);
    const card = page.locator("[data-org-card]").first();
    await card.click();
    await page.locator("[data-team-map-popover]").getByRole("button", { name: "Open page", exact: true }).click();
    const profile = page.locator("[data-bot-profile-page]");
    await profile.waitFor();
    await page.waitForFunction(() => !document.documentElement.dataset.morph);
    expect(await card.count()).toBe(0);
    if (mode === "clipped") await page.addStyleTag({ content: "[data-team-canvas] { max-height: 1px !important }" });
    if (mode === "missing") await page.addStyleTag({ content: "[data-org-card] { display: none !important }" });
    const exit = await profile.evaluate(async (root, scenario) => {
      if (scenario === "reduced") document.documentElement.dataset.reducedMotion = "true";
      const start = document.startViewTransition.bind(document);
      let transition: ViewTransition | undefined;
      document.startViewTransition = (update) => (transition = start(update));
      const button = root.querySelector("button")!;
      button.focus();
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      button.focus();
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      const inert = root.inert && root.getAttribute("aria-hidden") === "true" &&
        !root.contains(document.activeElement) && !root.contains(hit);
      if (!transition) {
        const effect = root.getAnimations().find(a => (a.effect as KeyframeEffect).getKeyframes().some(f => f.opacity === "0"));
        return { inert, duration: effect?.effect?.getComputedTiming().duration, box: null };
      }
      await transition.ready;
      const animations = document.getAnimations();
      const group = animations.find(a => (a.effect as KeyframeEffect).pseudoElement?.startsWith("::view-transition-group(morph-surface-bot"));
      const old = animations.find(a => (a.effect as KeyframeEffect).pseudoElement?.startsWith("::view-transition-old(morph-surface-bot"));
      const duration = (group ?? old)?.effect?.getComputedTiming().duration;
      if (!group) return { inert, duration, box: null };
      group.finish();
      const style = getComputedStyle(document.documentElement, (group.effect as KeyframeEffect).pseudoElement);
      const matrix = new DOMMatrix(style.transform);
      // The canvas zoom scales the group around its CSS transform origin.
      const [ox, oy] = style.transformOrigin.split(" ").map(parseFloat);
      const corner = matrix.transformPoint({ x: -ox!, y: -oy! });
      return { inert, duration, box: {
        x: corner.x + ox!, y: corner.y + oy!,
        width: parseFloat(style.width) * matrix.a, height: parseFloat(style.height) * matrix.d,
      } };
    }, mode);
    expect(exit.inert).toBe(true);
    expect(exit.duration).toBe(mode === "visible" ? MOTION_MS.ui : MOTION_MS.micro);
    await profile.waitFor({ state: "detached" });
    await page.waitForFunction(() => !document.documentElement.dataset.morph);
    if (mode !== "visible") expect(exit.box).toBeNull();
    else {
      const target = await card.boundingBox();
      for (const edge of ["x", "y", "width", "height"] as const) {
        expect(Math.abs(exit.box![edge] - target![edge])).toBeLessThan(1);
      }
      expect(await card.evaluate(el => el === document.activeElement)).toBe(true);
    }
  }, 30_000);
});
