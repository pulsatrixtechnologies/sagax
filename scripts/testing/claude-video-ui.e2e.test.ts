import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { build, preview } from "vite";
import { expect, it } from "vitest";
import { removeTempDir } from "../../server/testing/cleanup.ts";

const executablePath = process.env.SAGAX_CAPTURE_CHROME;
const chrome = process.platform === "darwin" && !executablePath;
const available = chrome || existsSync(executablePath || chromium.executablePath());

it.skipIf(!available && process.env.SAGAX_UI_E2E !== "1")("fits the video and transcript inside a Claude phone reply", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "claude-video-"));
  const config = {
    configFile: "vite.gallery.config.ts", cacheDir, logLevel: "error",
    build: { outDir: join(cacheDir, "dist"), minify: false, rollupOptions: { input: "src/gallery/desktop-top.html" } },
  } as const;
  try {
    await build(config);
    const gallery = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 } });
    try {
      const browser = await chromium.launch({ headless: true, ...(chrome ? { channel: "chrome" } : { executablePath }) });
      try {
        const base = gallery.resolvedUrls!.local[0]!;
        for (const width of [320, 390]) {
          const page = await browser.newPage({ viewport: { width, height: 844 } });
          await page.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
          await page.goto(base + "src/gallery/desktop-top.html?layout=claude&panel=closed&video");
          const row = page.locator('[data-retro-role="bot"]').filter({ has: page.locator(".vpc-card") });
          const button = row.locator(".vpc-footer button.vpc-chip");
          await button.waitFor({ timeout: 8000 });
          await page.evaluate(() => document.fonts.ready);
          const bounds = (await row.boundingBox())!;
          for (const item of [row.locator(".vpc-card"), button]) {
            const box = (await item.boundingBox())!;
            expect.soft(box.x).toBeGreaterThanOrEqual(bounds.x - 0.5);
            expect.soft(box.x + box.width).toBeLessThanOrEqual(Math.min(width, bounds.x + bounds.width) + 0.5);
          }
          await page.close();
        }
      } finally { await browser.close(); }
    } finally { await gallery.close(); }
  } finally { await removeTempDir(cacheDir); }
}, 120_000);
