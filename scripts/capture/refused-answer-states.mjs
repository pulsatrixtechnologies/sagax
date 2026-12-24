#!/usr/bin/env node
/**
 * Captures of the refused answers of #10169 (the gallery
 * src/gallery/refused-answer-states.html): each card after the person pressed
 * its button and the server refused, at 390 and 1440 px, light and dark,
 * French and English. Headless Chromium only: no window opens.
 * Usage: node scripts/capture/refused-answer-states.mjs --out DIR --tag before|after [--port N]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "output", "refused-answer-states"));
const tag = arg("--tag") ?? "after";
const port = Number(arg("--port") ?? 5423);
if (port === 5173) throw new Error("port 5173 is never used");
const skins = [{ id: "daylight", label: "light" }, { id: "midnight", label: "dark" }];
const widths = [{ width: 390, height: 640 }, { width: 1440, height: 640 }];
/** The control each case presses, by its words in either language. */
const press = {
  vault: /^(Pas maintenant|Not now)$/,
  meeting: /^(Rejoindre|Join)/,
  purchase: /^(Annuler|Cancel|Refuser|Decline|Deny)$/,
};

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "ignore", "ignore"], env: { ...process.env, NODE_ENV: "development" },
});
const base = `http://127.0.0.1:${port}/src/gallery/refused-answer-states.html`;
try {
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  for (let i = 0; i < 900; i += 1) {
    try { if ((await fetch(base)).status < 500) break; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  for (const { width, height } of widths) {
    for (const skin of skins) {
      for (const lang of ["fr", "en"]) {
        for (const which of ["vault", "meeting", "purchase", "overload"]) {
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
          page.on("pageerror", (error) => console.error(`page error ${which}: ${error.message}`));
          await page.goto(`${base}?${new URLSearchParams({ case: which, lang, skin: skin.id, width: String(width) })}`, { waitUntil: "load" });
          await page.waitForSelector("[data-shot='chat']", { timeout: 90_000 });
          await page.waitForFunction(() => document.body.innerText.trim().length > 10, undefined, { timeout: 30_000 });
          if (press[which]) {
            const byName = page.getByRole("button", { name: press[which] }).first();
            await byName.click({ timeout: 10_000 }).catch(async () => console.log(`no button for ${which} ${lang}:`, await page.locator("button").allInnerTexts()));
            await page.waitForTimeout(700);
          }
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({ path: join(outDir, `${tag}-${which}-${width}-${skin.label}-${lang}.png`) });
          await page.close();
        }
      }
    }
  }
  await browser.close();
} finally {
  vite.kill("SIGTERM");
}
