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

  it.each(["cold", "warm", "system", "in-app"] as const)("opens a %s record window with the expected motion", async (mode) => {
    await page.emulateMedia({ reducedMotion: mode === "system" ? "reduce" : "no-preference" });
    await page.goto(`${base}/src/gallery/record-window.html?lang=en&scene=ticket`);
    if (mode === "in-app") await page.evaluate(() => { document.documentElement.dataset.reducedMotion = "true"; });
    await page.addStyleTag({ content: `[data-record-card], [data-record-window] { animation-play-state: paused !important; }` });
    const chip = page.locator('[data-record-link="ticket"]').first();
    if (mode === "warm") {
      await chip.hover();
      await page.waitForTimeout(250);
    }
    const source = (await chip.boundingBox())!;
    await chip.click();
    const frame = page.locator("[data-record-window]").first();
    const motion = await frame.evaluate((frame) => {
      const host = frame.closest("[data-record-card]")!;
      const style = getComputedStyle(frame);
      const box = frame.getBoundingClientRect();
      return {
        name: style.animationName,
        duration: style.animationDuration,
        transform: style.transform,
        hostName: getComputedStyle(host).animationName,
        hostDuration: getComputedStyle(host).animationDuration,
        box: { x: box.x, y: box.y, width: box.width, height: box.height },
      };
    });

    if (mode === "system" || mode === "in-app") {
      expect(motion.transform).toBe("none");
      expect(motion.hostName).toBe("motion-fade-in");
      expect(motion.hostDuration).toBe(`${MOTION_MS.micro / 1000}s`);
    } else {
      // The window's grow is the view transition morph, not a CSS animation on
      // the frame: the card element itself carries no entrance animation (#7434).
      expect(motion.name).toBe("none");
      expect(motion.hostName).toBe("none");
      for (const edge of ["x", "y", "width", "height"] as const) {
        expect(Math.abs(motion.box[edge] - source[edge])).toBeLessThan(1);
      }
    }
    await page.keyboard.press("Escape");
    const exit = await page.locator("[data-record-card]").first().evaluate((host) => ({
      duration: getComputedStyle(host).animationDuration,
      inert: host.hasAttribute("inert"),
    }));
    expect(exit).toEqual({ duration: `${MOTION_MS.micro / 1000}s`, inert: true });
  }, 30_000);
});
