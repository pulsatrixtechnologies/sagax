// In Customize, the bar of a movable Settings block (handle, Move up, Move
// down, eye) stands in a row of its own: it covers no label and no choice.
// Only a real browser can tell, so the boxes are measured in headless Chrome.
import { existsSync, realpathSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../", import.meta.url));
const executablePath = process.env.SAGAX_CAPTURE_CHROME || chromium.executablePath();
const suite = existsSync(executablePath) || process.env.SAGAX_UI_E2E === "1" ? describe : describe.skip;

suite("movable Settings blocks in Customize", () => {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base: string;

  beforeAll(async () => {
    vite = await createServer({
      configFile: false,
      envFile: false,
      root,
      plugins: [tailwindcss()],
      resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
      server: { host: "127.0.0.1", watch: null, hmr: false, fs: { allow: [root, realpathSync("node_modules")] } },
    });
    await vite.listen(0);
    base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`;
    browser = await chromium.launch({ headless: true, executablePath });
  }, 120_000);

  afterAll(async () => {
    try { await browser?.close(); } finally { await vite?.close(); }
  });

  /** The preview page, drawn and ready. Returns its Customize button. */
  async function open(page: Page) {
    await page.route("**/api/**", (route) => route.fulfill({ json: { mode: "ask", rules: [] } }));
    await page.route(`${base}/`, (route) => route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><body><div id="root"></div><script type="module" src="/scripts/testing/settings-choice-handles-preview.tsx"></script></body></html>`,
    }));
    // The Customize button belongs to the preview harness, not to src/, so
    // it is found by its accessible name: renderer-smoke-hooks only allows
    // hooks the app itself writes (#10301).
    const customize = page.getByRole("button", { name: "Customize" });
    await page.goto(`${base}/`);
    // A cold Vite server can invalidate the first document while optimizing dependencies.
    await customize.waitFor({ timeout: 30_000 }).catch(async () => {
      await page.goto(`${base}/`);
      await customize.waitFor({ timeout: 60_000 });
    });
    return customize;
  }

  it.each([1440, 500, 390])("keeps every bar off the labels and choices at %ipx", async (width) => {
    const page = await browser!.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    try {
      const customize = await open(page);
      await customize.click();
      await page.locator("[data-ui-movable-bar]").nth(4).waitFor();
      const measured = await page.evaluate(() => {
        const content = [...document.querySelectorAll("[data-ui-movable-body] *")].filter((node) =>
          node.matches("button, label, input, select, [role='radio']")
          || [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent!.trim()));
        const boxes = content.map((node) => ({ node, box: node.getBoundingClientRect() }))
          // the screen-reader copies are one pixel wide and draw nothing
          .filter(({ box }) => box.width > 1 && box.height > 1);
        const covered: string[] = [];
        for (const bar of document.querySelectorAll("[data-ui-movable-bar]")) {
          const a = bar.getBoundingClientRect();
          for (const { node, box: b } of boxes) {
            if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5
              && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) {
              covered.push(`${bar.parentElement!.getAttribute("data-ui-movable")}: ${node.textContent!.trim() || node.tagName}`);
            }
          }
        }
        return { bars: document.querySelectorAll("[data-ui-movable-bar]").length, content: boxes.length, covered };
      });
      expect(measured.bars).toBe(5);
      expect(measured.content).toBeGreaterThan(10);
      expect(measured.covered).toEqual([]);
    } finally {
      await page.close();
    }
  }, 150_000);

  it.each([
    ["Tab", "skinMode", "chatAccent"],
    ["Shift+Tab", "botAccent", "chatAccent"],
  ])("%s from the open %s menu moves to the adjacent Settings row", async (key, from, to) => {
    const page = await browser!.newPage();
    try {
      await open(page);
      const trigger = (row: string) => page.locator(`[data-settings-window] [data-settings-row="${row}"] [aria-haspopup="listbox"]`);
      await trigger(from).press("Enter");
      await page.locator('[role="listbox"] [role="option"]:focus').waitFor();
      await page.keyboard.press(key);
      expect(await page.getByRole("listbox").count()).toBe(0);
      expect(await trigger(to).evaluate((button) => button === document.activeElement)).toBe(true);
    } finally {
      await page.close();
    }
  }, 150_000);

  // #11365: a layout rule on the rows once beat the search's own two rules.
  it.each([1440, 390])("hides the rows a search misses and highlights the one it finds at %ipx", async (width) => {
    const page = await browser!.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    try {
      await open(page);
      const read = () => page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.background = "var(--color-selected)";
        const selected = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return ["skinMode", "chatAccent", "botAccent"].map((id) => {
          const row = document.querySelector<HTMLElement>(`[data-settings-row="${id}"]`)!;
          const style = getComputedStyle(row);
          const box = row.getBoundingClientRect();
          const label = document.getElementById(row.getAttribute("aria-labelledby")!)!.getBoundingClientRect();
          return {
            id,
            shown: style.display !== "none",
            highlighted: style.backgroundColor === selected,
            line: style.backgroundImage !== "none",
            height: box.height,
            offCentre: Math.abs((label.top + label.bottom - box.top - box.bottom) / 2) > 1,
          };
        });
      });
      const row = { shown: true, highlighted: false, line: true, height: 56, offCentre: false };
      expect(await read()).toEqual([
        { ...row, id: "skinMode", line: false }, { ...row, id: "chatAccent" }, { ...row, id: "botAccent" },
      ]);
      await page.getByRole("textbox", { name: "Search" }).fill("app accent");
      // reduced motion keeps a 0.01ms transition: the first read can still see the old fill
      await expect.poll(read).toMatchObject([
        { id: "skinMode", shown: false }, { id: "chatAccent", shown: false }, { ...row, id: "botAccent", highlighted: true },
      ]);
    } finally {
      await page.close();
    }
  }, 150_000);
});
