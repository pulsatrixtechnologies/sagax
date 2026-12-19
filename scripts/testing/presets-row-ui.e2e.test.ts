// The Presets row on the real renderer, headless (#8539). The row of five
// tiles must read as one row at every supported width: every tile the same
// height, every label on a single line in English and in French, nothing
// clamped away behind an ellipsis that hides which preset a tile is. The page
// is the Presets gallery (src/gallery/interface-presets.html: the real
// InterfacePresets in a settings card), in a headless Chromium, light and
// dark, English and French, at the widths the issue names.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a Chrome binary, run headless). Without one it is skipped with a notice;
// SAGAX_UI_E2E=1 makes the missing browser a failure. SAGAX_UI_PORT pins the
// gallery's port (any free port otherwise).
import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { REPO_ROOT } from "./preview-fixture.ts";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping presets row ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 900, height: 700 },
] as const;
const SKINS = [
  { id: "pulsatrix-light", scheme: "light" },
  { id: "pulsatrix", scheme: "dark" },
] as const;
const LANGS = ["en", "fr"] as const;

const measure = (page: Page) => page.evaluate(() => {
  const row = document.querySelector("[data-settings-row=interfacePresets]")!;
  const tiles = [...row.querySelectorAll("[data-preset-tile]")] as HTMLElement[];
  return {
    rowOverflow: row.scrollWidth > row.clientWidth + 1,
    tiles: tiles.map((tile) => {
      const label = tile.children[1].firstElementChild as HTMLElement;
      const range = document.createRange();
      range.selectNodeContents(label);
      return {
        id: tile.getAttribute("data-preset-tile")!,
        tileHeight: tile.getBoundingClientRect().height,
        lines: range.getClientRects().length,
        labelOverflow: label.scrollHeight > label.clientHeight + 1 || label.scrollWidth > label.clientWidth + 1,
        rowOverflow: false,
      };
    }),
  };
});

suite("the Presets row on the real renderer (#8539)", () => {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    const port = Number(process.env.SAGAX_UI_PORT ?? 0);
    vite = await createServer({
      root: REPO_ROOT,
      configFile: join(REPO_ROOT, "vite.gallery.config.ts"),
      logLevel: "error",
      server: { host: "127.0.0.1", port, strictPort: port > 0 },
    });
    await vite.listen();
    base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/src/gallery/interface-presets.html`;
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await vite?.close();
  });

  for (const viewport of VIEWPORTS) {
    for (const skin of SKINS) {
      for (const lang of LANGS) {
        it(`${viewport.width}x${viewport.height} ${skin.id} ${lang}: one row, equal tiles, one line per label, nothing clamped`, async () => {
          const page = await browser!.newPage({ viewport: { width: viewport.width, height: viewport.height }, colorScheme: skin.scheme });
          await page.route("**/api/**", (route) => route.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
          await page.goto(`${base}?skin=${skin.id}&lang=${lang}&state=worn`, { waitUntil: "networkidle" });
          await page.waitForSelector("[data-preset-tile]");
          const { rowOverflow, tiles } = await measure(page);
          await page.close();
          expect(tiles.map((tile) => tile.id), "the five tiles, in order").toEqual(["sagax", "claude", "grok", "duet", "dots"]);
          expect(rowOverflow, "the row does not run past the card").toBe(false);
          const heights = new Set(tiles.map((tile) => Math.round(tile.tileHeight)));
          expect(heights.size, `every tile the same height, got ${tiles.map((tile) => `${tile.id}:${tile.tileHeight}`).join(" ")}`).toBe(1);
          for (const tile of tiles) {
            expect(tile.lines, `${tile.id} label sits on one line`).toBe(1);
            expect(tile.labelOverflow, `${tile.id} label is not clamped behind an ellipsis`).toBe(false);
          }
        });
      }
    }
  }
});