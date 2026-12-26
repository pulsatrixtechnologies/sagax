import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";

describe.skipIf(!available && !required)("widget notice keyboard focus", () => {
  let gallery: ViteDevServer;
  let browser: Browser;
  const cacheDir = mkdtempSync(join(tmpdir(), "widget-notice-"));

  beforeAll(async () => {
    gallery = await createServer({
      root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error",
      server: { host: "127.0.0.1", port: 53687, strictPort: false },
    });
    await gallery.listen();
    browser = await chromium.launch({ executablePath, headless: true });
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
    await gallery?.close();
    await removeTempDir(cacheDir);
  });

  it.each(["inline", "fullscreen"])("returns focus after Enter on Close (%s)", async (mode) => {
    const page = await browser.newPage();
    try {
      await page.goto(new URL("/src/gallery/html-widgets.html?only=Tools&lang=en", gallery.resolvedUrls!.local[0]).href);
      const widget = page.locator("[data-widget-frame]");
      const full = mode === "fullscreen";
      if (full) await widget.locator("[data-widget-tools] button").last().press("Enter");
      const scope = full ? page.getByRole("dialog") : widget;
      const cost = scope.frameLocator("iframe").frameLocator("iframe").locator("#cost");
      await cost.fill("42");
      await cost.evaluate(() => window.dispatchEvent(new Event("unhandledrejection")));
      const notice = scope.getByRole("alert");
      await notice.getByRole("button", { name: "Close", exact: true }).press("Enter");
      await notice.waitFor({ state: "detached" });
      const target = full ? scope.getByRole("button") : widget;
      expect(await target.evaluate((el) => el === document.activeElement)).toBe(true);
      expect(await cost.inputValue()).toBe("42");
    } finally {
      await page.close();
    }
  }, 60_000);
});
