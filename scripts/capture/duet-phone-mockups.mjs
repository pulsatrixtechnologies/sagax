import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
const out = join(cwd, "docs/mockups/duet-phone");
await mkdir(out, { recursive: true });
const port = 5689;
const base = `http://127.0.0.1:${port}/src/gallery/duet-phone-mockups.html`;
const vite = spawn(process.execPath, [
  "node_modules/vite/bin/vite.js", "--config", "vite.gallery.config.ts",
  "--host", "127.0.0.1", "--strictPort", "--port", String(port),
], { cwd, stdio: ["ignore", "pipe", "inherit"] });

async function capture(page, width, theme) {
  for (const screen of ["topics", "tasks", "work", "voice"]) {
    for (const proposal of ["current", "a", "b", "c"]) {
      const name = `${screen}-${proposal}-${width}-${theme}`;
      await page.goto(`${base}?screen=${screen}&proposal=${proposal}&skin=duet-${theme}`);
      await page.waitForSelector("[data-phone-ready]", { state: "attached", timeout: 60000 });
      await page.waitForSelector("[data-layout-tabs]", { timeout: 10000 });
      if (screen === "voice" && proposal !== "current") {
        await page.waitForSelector("[data-audio-study]");
      }
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw Error(name);
      await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
      console.log(name);
    }
  }
}

let browser;
try {
  await new Promise((resolve, reject) => {
    vite.on("error", reject);
    vite.on("exit", () => reject(Error("Gallery exited")));
    vite.stdout.on("data", data => { if (String(data).includes(String(port))) resolve(); });
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const [width, height] of [[390, 844], [430, 932]]) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    const failures = [];
    page.on("pageerror", error => failures.push(error));
    page.setDefaultNavigationTimeout(90000);
    for (const theme of ["light", "dark"]) await capture(page, width, theme);
    await page.close();
    if (failures.length) throw new AggregateError(failures);
  }
} finally {
  try { await browser?.close(); } finally { vite.kill("SIGTERM"); }
}
