import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";
import { join } from "node:path";

const server = await createServer({
  configFile: "vite.gallery.config.ts",
  server: { host: "127.0.0.1", port: 54873, strictPort: true },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const before = process.argv.includes("--before");
  for (const style of ["sagax", "grok"]) {
    for (const mode of ["light", "dark"]) {
      const skin = style === "grok" ? "reference-" + mode : mode === "light" ? "pulsatrix-light" : "pulsatrix";
      for (const variant of before ? ["before"] : ["A", "B", "C"]) {
        const page = await browser.newPage({ viewport: { width: 990, height: 980 } });
        page.on("pageerror", e => console.error(e.message));
        if (before) await page.addInitScript(layout => localStorage.setItem("sagax.interfaceLayout.v1", layout), style);
        const gallery = before ? "settings-pages" : "new-badge";
        await page.goto(server.resolvedUrls.local[0] + `src/gallery/${gallery}.html?section=general&subPage=general.appearance&lang=fr&skin=${skin}&variant=${variant}`);
        await page.locator('[data-settings-row="interfacePresets"]').waitFor();
        await page.evaluate(() => document.fonts.ready);
        if (!before) await page.locator("[data-setting-new=interfacePresets]").waitFor();
        await page.waitForTimeout(650);
        await page.screenshot({ path: join("docs/screenshots/new-badge", `${style}-${mode}-${variant}.png`) });
        if (variant === "A") {
          // The preset tiles are visible. The accent row is below the fold on Grok Bot.
          await page.waitForTimeout(650);
          assert.equal(await page.locator("[data-setting-new=interfacePresets]").count(), 1);
          if (style === "sagax") {
            const bar = page.locator("[data-setting-new=messageBar]");
            await bar.scrollIntoViewIfNeeded();
            await page.waitForTimeout(1100);
          }
          await page.locator("[data-settings-subpage] nav button").click();
          await page.locator('[data-settings-card="general.appearance"]').waitFor();
          const dot = page.locator('[data-settings-nav-row="general"] [role="img"]');
          if (style === "sagax") await dot.waitFor({ state: "detached" });
          else await dot.waitFor();
          await page.reload();
          await page.locator('[data-settings-row="interfacePresets"]').waitFor();
          assert.equal(await page.locator("[data-setting-new=interfacePresets]").count(), 0);
          assert.equal(await page.locator("[data-setting-new=messageBar]").count(), 0);
          console.log("Verified dwell, navigation and reload", style, mode);
        }
        await page.close();
      }
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
