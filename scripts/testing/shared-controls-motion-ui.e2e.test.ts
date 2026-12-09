import { existsSync, realpathSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Browser, type Page } from "playwright";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRIMARY_PILL, Switch } from "../../src/components/SettingsPrimitives";
import { CIRCLE_CLOSE_BUTTON } from "../../src/lib/circle-button";
import { MOTION_MS } from "../../src/lib/motion";

const root = fileURLToPath(new URL("../../", import.meta.url));
const executablePath = process.env.SAGAX_CAPTURE_CHROME;
const available = existsSync(executablePath || chromium.executablePath());
const required = process.env.SAGAX_UI_E2E === "1";
const suite = available || required ? describe : describe.skip;

suite("shared control transitions", () => {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let page: Page;
  let base: string;

  beforeAll(async () => {
    vite = await createServer({
      configFile: false,
      envFile: false,
      root,
      plugins: [tailwindcss()],
      optimizeDeps: { noDiscovery: true },
      server: { host: "127.0.0.1", watch: null, hmr: false, fs: { allow: [root, realpathSync("node_modules")] } },
    });
    await vite.listen(0);
    base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`;
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage();
    const controls = renderToStaticMarkup(createElement("main", null,
      createElement("button", { className: PRIMARY_PILL }, "Save"),
      createElement("button", { className: CIRCLE_CLOSE_BUTTON }, "Close"),
      createElement(Switch, { checked: false, "aria-label": "Notifications" }),
    ));
    await page.route(`${base}/`, (route) => route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html data-skin="pulsatrix"><link rel="stylesheet" href="/src/styles.css"><body>${controls}</body></html>`,
    }));
  }, 60_000);

  afterAll(async () => {
    try {
      // Dispose of the page before requesting the browser shutdown.
      await page?.close();
    } finally {
      try { await browser?.close(); } finally { await vite?.close(); }
    }
  });

  it.each(["full", "system", "in-app"] as const)("uses the expected transitions with %s motion", async (preference) => {
    await page.emulateMedia({ reducedMotion: preference === "system" ? "reduce" : "no-preference" });
    await page.goto(base);
    if (preference === "in-app") {
      await page.evaluate(() => { document.documentElement.dataset.reducedMotion = "true"; });
    }
    const reduced = preference !== "full";
    const track = page.getByRole("switch");
    const controls = [
      { locator: page.getByRole("button", { name: "Save" }), property: "scale", duration: MOTION_MS.micro },
      { locator: page.getByRole("button", { name: "Close" }), property: "scale", duration: MOTION_MS.micro },
      { locator: track, property: "background-color", duration: MOTION_MS.ui },
      { locator: track.locator("span"), property: "translate", duration: MOTION_MS.ui },
    ];
    for (const { locator, property, duration } of controls) {
      const style = await locator.evaluate((element) => {
        const { transitionProperty, transitionDuration } = getComputedStyle(element);
        return { transitionProperty, transitionDuration };
      });
      if (reduced) {
        expect(style.transitionProperty).toBe("none");
      } else {
        expect(style.transitionProperty.split(", ")).toContain(property);
        expect(new Set(style.transitionDuration.split(", "))).toEqual(new Set([`${duration / 1000}s`]));
      }
    }
    for (const { locator } of controls.slice(0, 2)) {
      await locator.hover();
      await page.mouse.down();
      try {
        await expect.poll(() => locator.evaluate((element) => getComputedStyle(element).scale))
          .toBe(reduced ? "none" : "0.98");
      } finally {
        await page.mouse.up();
      }
    }
  });
});
