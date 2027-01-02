import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || chromium.executablePath();
const required = process.env.SAGAX_UI_E2E === "1";

describe.runIf(required || existsSync(executablePath))("PDF file actions (#11187)", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let pdf: Buffer;
  let cacheDir: string;

  beforeAll(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "pdf-viewer-"));
    server = await createServer({
      cacheDir,
      server: { host: "127.0.0.1", port: 5380 },
      optimizeDeps: { entries: ["src/gallery/pdf-viewer.html"] },
    });
    await server.listen();
    browser = await chromium.launch({ headless: true, executablePath });
    const document = await browser.newPage();
    await document.setContent("<p style='break-after:page'>Atlas</p>".repeat(12));
    pdf = await document.pdf();
    await document.close();
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
    if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  });

  for (const layout of ["sagax", "claude", "grok", "dots"]) {
    it(`keeps the file actions together and Customize reachable in ${layout}`, async () => {
      const [width, lang] = layout === "dots" ? [390, "fr"] as const : [768, "en"] as const;
      const page = await browser.newPage({ viewport: { width, height: 840 }, reducedMotion: "reduce" });
      try {
        await page.route("**/api/threads/demo/messages/demo/file", route => route.fulfill({ body: pdf, contentType: "application/pdf" }));
        await page.goto(server.resolvedUrls!.local[0] + `src/gallery/pdf-viewer.html?layout=${layout}&lang=${lang}`);
        const dialog = page.locator("dialog:modal");
        await dialog.locator("canvas[data-rendered]").first().waitFor({ timeout: 60_000 });
        if (layout === "dots") await dialog.locator("header [aria-haspopup=dialog]").waitFor();
        await page.evaluate(() => document.fonts.ready);
        const header = dialog.locator("header");
        const geometry = await header.evaluate(node => {
          const input = node.querySelector<HTMLInputElement>('input[type="search"]')!;
          const context = document.createElement("canvas").getContext("2d")!;
          context.font = getComputedStyle(input).font;
          return {
            close: node.lastElementChild!.getBoundingClientRect().top,
            title: node.querySelector("h2")!.getBoundingClientRect().bottom,
            fits: context.measureText(input.placeholder).width <= input.clientWidth,
          };
        });
        expect(geometry.close).toBeLessThan(geometry.title);
        expect(geometry.fits).toBe(true);
        const action = (id: string) => dialog.locator(`[data-ui-movable=${id}] button`);
        const top = (id: string) => action(id).evaluate(button => button.getBoundingClientRect().top);
        expect(await top("print")).toBe(await top("save"));
        expect(await top("print")).toBe(await dialog.locator("header output").evaluate(node =>
          node.previousElementSibling!.getBoundingClientRect().top));
        await action("print").click({ button: "right" });
        await dialog.locator("[data-ui-customize-menu-id=print] [role=menuitem]").click({ timeout: 5000 });
        await dialog.locator("[data-ui-movable-hide=print]").click();
        await dialog.locator("[data-ui-customize-restore=print]").click();
        await dialog.locator("[data-ui-customize-save]").click();
        expect(await action("print").isVisible()).toBe(true);
      } finally {
        await page.close();
      }
    }, 120_000);
  }

  it("keeps Close beside a long title on a wide screen", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.route("**/api/threads/demo/messages/demo/file", route => route.fulfill({ body: pdf, contentType: "application/pdf" }));
      const name = "Annual report ".repeat(20) + ".pdf";
      await page.goto(server.resolvedUrls!.local[0] + "src/gallery/pdf-viewer.html?name=" + encodeURIComponent(name));
      const header = page.locator("dialog:modal header");
      await header.locator("input[type=search]").waitFor();
      await page.evaluate(() => document.fonts.ready);
      expect(await header.evaluate(node => {
        const title = node.querySelector("h2")!.getBoundingClientRect();
        const close = node.lastElementChild!.getBoundingClientRect();
        return title.width > 0 && close.top < title.bottom && close.right <= node.getBoundingClientRect().right;
      })).toBe(true);
    } finally {
      await page.close();
    }
  }, 120_000);

  it("asks about Reset to defaults above the viewer, and follows the dialogs", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    try {
      await page.route("**/api/threads/demo/messages/demo/file", route => route.fulfill({ body: pdf, contentType: "application/pdf" }));
      await page.goto(server.resolvedUrls!.local[0] + "src/gallery/pdf-viewer.html?layout=sagax&lang=en");
      const viewer = page.locator("dialog[data-work-preview], dialog:has(canvas)").first();
      await viewer.locator("canvas[data-rendered]").first().waitFor({ timeout: 60_000 });
      await viewer.locator("[data-ui-movable=print] button").click({ button: "right" });
      await viewer.locator("[data-ui-customize-menu-id=print] [role=menuitem]").click({ timeout: 5000 });
      await viewer.locator("[data-ui-movable-hide=print]").click();
      const reset = page.locator("[data-ui-customize-reset]");
      const asked = page.getByRole("alertdialog");
      const cancel = asked.locator("button:not([data-confirm-action])");
      const restore = page.locator("[data-ui-customize-restore=print]");
      const focused = (target: typeof cancel) => target.evaluate(node => node === document.activeElement);

      // Cancel, by the button then by Escape: nothing changes, the viewer stays.
      await reset.click();
      await expect.poll(() => focused(cancel)).toBe(true);
      await cancel.click({ timeout: 5000 });
      expect(await asked.count()).toBe(0);
      expect(await focused(reset)).toBe(true);
      expect(await restore.isVisible()).toBe(true);
      await reset.click();
      await page.keyboard.press("Tab");
      expect(await focused(asked.locator("[data-confirm-action]"))).toBe(true);
      await page.keyboard.press("Escape");
      expect(await asked.count()).toBe(0);
      expect(await viewer.isVisible()).toBe(true);
      expect(await restore.isVisible()).toBe(true);

      // A second dialog opens above, then goes away, while the question is asked.
      await reset.click();
      await page.evaluate(() => {
        const above = document.createElement("dialog");
        above.id = "above";
        document.body.append(above);
        above.showModal();
      });
      await page.locator("#above [role=alertdialog]").waitFor();
      await expect.poll(() => focused(cancel)).toBe(true);
      await cancel.click({ trial: true, timeout: 5000 });
      await page.evaluate(() => document.getElementById("above")!.remove());
      await viewer.locator("[role=alertdialog]").waitFor();
      expect(await asked.count()).toBe(1);
      await expect.poll(() => focused(cancel)).toBe(true);
      await cancel.click({ timeout: 5000 });
      expect(await asked.count()).toBe(0);
      expect(await focused(reset)).toBe(true);

      // Confirm: the hidden action is back.
      await reset.click();
      await asked.locator("[data-confirm-action]").click({ timeout: 5000 });
      expect(await asked.count()).toBe(0);
      expect(await restore.count()).toBe(0);
      expect(await viewer.locator("[data-ui-movable=print]").isVisible()).toBe(true);

      // The viewer closes while the question is asked: it moves to the page, alone.
      await reset.click();
      await viewer.evaluate(node => (node as HTMLDialogElement).close());
      await page.locator("body > div > [role=alertdialog]").waitFor();
      expect(await asked.count()).toBe(1);
      await expect.poll(() => focused(cancel)).toBe(true);
      await cancel.click({ timeout: 5000 });
      expect(await asked.count()).toBe(0);
      expect(await reset.count()).toBe(1);
      expect(await focused(reset)).toBe(true);
    } finally {
      await page.close();
    }
  }, 120_000);
});
