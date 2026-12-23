import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const out = "docs/mockups/easy-install";
await mkdir(out, { recursive: true });
const server = await createServer({
  configFile: "vite.gallery.config.ts",
  envDir: false,
  server: { host: "127.0.0.1", port: 5496, strictPort: true, open: false, hmr: false },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.on("pageerror", error => console.error(error));
  await page.goto(server.resolvedUrls.local[0] + "src/gallery/easy-install-mockups.html");
  await page.waitForSelector(".study");
  await page.addStyleTag({ content: "* { transition: none !important; animation: none !important }" });
  const scenes = await page.evaluate(() => document.documentElement.dataset.scenes.split(","));
  for (const width of [640, 1280]) {
    await page.setViewportSize({ width, height: width * 5 / 8 });
    for (const theme of ["light", "dark"]) {
      for (const entry of ["A-fr", "B-fr", "C-fr", "A-en"]) {
        const [variant, lang] = entry.split("-");
        for (const scene of scenes) {
          const name = [scene, entry, theme].join("-");
          if (process.argv[2] && !process.argv.slice(2).some(filter => name.includes(filter))) continue;
          const overflow = await page.evaluate(async params => {
            await new Promise(resolve => {
              window.addEventListener("hashchange", resolve, { once: true });
              location.hash = new URLSearchParams(params).toString();
            });
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            await document.fonts.ready;
            const main = document.querySelector(".study");
            if (main.dataset.scene !== params.scene || main.dataset.variant !== params.variant) throw Error("Stale scene");
            return main.scrollWidth > main.clientWidth || (innerWidth === 1280 && main.scrollHeight > main.clientHeight);
          }, { scene, variant, lang, theme, width });
          if (overflow) throw Error('Overflow ' + name + ' at ' + width);
          if (width === 1280) await page.screenshot({ path: join(out, name + ".png") });
        }
        console.log(width, theme, entry, "passed");
      }
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
