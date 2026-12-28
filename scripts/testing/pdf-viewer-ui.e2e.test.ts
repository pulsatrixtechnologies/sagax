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
});
