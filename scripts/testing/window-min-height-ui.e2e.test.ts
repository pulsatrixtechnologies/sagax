// The smallest window the desktop app allows (electron/window-state.cjs): in
// every layout and at every text size, each control that does not scroll is
// whole inside it (#11778). The real App, in headless Chrome.
import { createRequire } from "node:module";

import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb } from "../control-omb.ts";
import { launchHeadlessBrowser } from "./headless-browser.ts";
import { mountPreview, type MountedPreview } from "./preview-fixture.ts";
import { serveFiles, type PageFile } from "./serve-files.ts";

const { MIN_BOUNDS } = createRequire(import.meta.url)("../../electron/window-state.cjs") as { MIN_BOUNDS: { width: number; height: number } };

describe("the smallest desktop window", () => {
  let fixture: Awaited<ReturnType<typeof launchVerificationServer>>;
  let ui: MountedPreview;
  let browser: Browser;
  const files = new Map<string, Promise<PageFile>>();

  beforeAll(async () => {
    fixture = await launchVerificationServer();
    const { url } = fixture.info;
    for (const name of ["Nimbus", "Atlas"]) await runControlOmb(["new-bot", "--name", name, "--url", url]);
    const terms = await fetch(`${url}/api/me/terms`).then((r) => r.json()) as { current?: string };
    if (terms.current) await fetch(`${url}/api/me/terms`, { method: "POST", headers: { origin: url, "content-type": "application/json" }, body: JSON.stringify({ version: terms.current }) });
    ui = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__window.html", title: "Window", logLevel: "error" });
    browser = await launchHeadlessBrowser();
  }, 240_000);
  afterAll(async () => {
    await browser?.close();
    await ui?.close();
    await fixture?.close();
  });

  it.each(["grok", "claude", "dots"].flatMap((layout) => ["default", "large", "xlarge"].map((size) => [layout, size] as const)))("cuts no control: %s, %s text", async (layout, size) => {
    const context = await browser.newContext({ viewport: MIN_BOUNDS, reducedMotion: "reduce" });
    try {
      await serveFiles(context, new URL(ui.previewUrl).origin, files);
      const page = await context.newPage();
      await page.addInitScript((layout) => {
        localStorage.setItem("omb-language", "en");
        localStorage.setItem("sagax.interfaceLayout.v1", layout);
      }, layout);
      await page.goto(ui.previewUrl, { timeout: 120_000 });
      await page.waitForSelector("[data-composer-box]", { timeout: 90_000 });
      // what src/lib/accessibility-preferences.ts writes in a browser; the desktop app zooms its window by as much
      await page.evaluate((size) => {
        if (size !== "default") document.documentElement.dataset.textSize = size;
        window.dispatchEvent(new Event("resize"));
        return document.fonts.ready.then(() => {});
      }, size);
      await page.waitForTimeout(500);
      const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, a[href], input, textarea, select, [role=button], [role=tab]")].flatMap((control) => {
        const box = control.getBoundingClientRect();
        if (box.width < 2 || box.height < 2 || getComputedStyle(control).visibility === "hidden" || control.closest("[inert], [aria-hidden=true], .sr-only") || box.right <= 0) return [];
        // in the conversation and the lists, what is out of sight is a scroll away
        for (let up = control.parentElement; up; up = up.parentElement) {
          if (/auto|scroll/.test(getComputedStyle(up).overflowY) && up.scrollHeight > up.clientHeight + 1 && !up.closest("[data-icon-rail]")) return [];
        }
        const whole = box.top > -1 && box.left > -1 && box.bottom < innerHeight + 1 && box.right < innerWidth + 1;
        return whole ? [] : [`${control.getAttribute("aria-label") ?? control.textContent}: ${[box.left, box.top, box.right, box.bottom].map(Math.round).join()}`];
      }));
      expect(cut).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)).toBeLessThanOrEqual(0);
      // the rail's places have room without scrolling
      expect(await page.evaluate(() => [...document.querySelectorAll("[data-icon-rail] > nav")].every((rail) => rail.scrollHeight <= rail.clientHeight))).toBe(true);
    } finally {
      await context.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
    }
  }, 150_000);
});
