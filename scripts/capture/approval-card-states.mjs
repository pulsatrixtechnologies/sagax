#!/usr/bin/env node
/**
 * Captures of the approval card states of #10168 (the gallery
 * src/gallery/approval-card-states.html), at 390 and 1440 px, light and dark,
 * French and English, and a keyboard check: the card is answered with Enter
 * and the element holding the focus is printed. Headless Chromium only.
 * Usage: node scripts/capture/approval-card-states.mjs --out DIR --tag before|after [--port N]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "output", "approval-card-states"));
const tag = arg("--tag") ?? "after";
const port = Number(arg("--port") ?? 5421);
if (port === 5173) throw new Error("port 5173 is never used");
const cases = ["folder", "quiet", "applied", "summary", "panel", "rule", "rule-change", "rule-done", "secret", "secret-done"];
const skins = [{ id: "daylight", label: "light" }, { id: "pulsatrix", label: "dark" }];
const only = arg("--only")?.split(",");
const widths = [{ width: 390, height: 640 }, { width: 1440, height: 640 }];

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "ignore", "ignore"], env: { ...process.env, NODE_ENV: "development" },
});
const base = `http://127.0.0.1:${port}/src/gallery/approval-card-states.html`;
try {
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  for (let i = 0; i < 240; i += 1) {
    try { if ((await fetch(base)).status < 500) break; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const open = async (which, width, height, skin, lang) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    page.on("pageerror", (error) => console.error(`page error ${which}: ${error.message}`));
    await page.goto(`${base}?${new URLSearchParams({ case: which, lang, skin, width: String(width) })}`, { waitUntil: "load" });
    await page.waitForSelector("[data-shot='chat']");
    await page.waitForFunction(() => document.body.innerText.trim().length > 10, undefined, { timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    // the secret cases are read with everything folded open
    if (which.startsWith("secret")) {
      for (let pass = 0; pass < 2; pass += 1) {
        for (const button of await page.locator("[data-shot='chat'] button[aria-expanded='false']").all()) await button.click();
      }
      await page.mouse.move(0, 0);
      await page.evaluate(() => document.activeElement?.blur());
      console.log(`token written ${which} ${width} ${skin} ${lang}:`, await page.evaluate(() => document.documentElement.outerHTML.includes("synthetic0000")));
    }
    await page.waitForTimeout(400);
    return page;
  };
  for (const { width, height } of widths) {
    for (const skin of skins) {
      for (const lang of ["fr", "en"]) {
        for (const which of cases.filter((entry) => !only || only.includes(entry))) {
          const page = await open(which, width, height, skin.id, lang);
          await page.screenshot({ path: join(outDir, `${tag}-${which}-${width}-${skin.label}-${lang}.png`) });
          // what runs past the card, or past the window, is a defect
          const overflow = await page.evaluate(() => [...document.querySelectorAll("[data-approval-actions] button")]
            .filter((node) => { const box = node.getBoundingClientRect(); const card = node.closest("[data-inline-approval], [data-tour='approval']")?.getBoundingClientRect(); return box.right > innerWidth || box.left < 0 || (card && (box.right > card.right + 1 || box.left < card.left - 1)); })
            .map((node) => node.textContent));
          if (overflow.length) console.log(`overflow ${which} ${width} ${skin.label} ${lang}: ${overflow.join(" | ")}`);
          await page.close();
        }
      }
    }
  }
  for (const which of only ? [] : ["summary", "rule"]) {
    const page = await open(which, 1440, 640, "daylight", "en");
    const answer = page.locator("[data-decision='allow'], [data-approval-actions] button:last-child").first();
    if (await answer.count()) {
      await answer.focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(500);
      console.log(`focus after Enter (${which}):`, await page.evaluate(() => document.activeElement?.tagName));
    } else console.log(`no answer button in ${which}`);
    await page.close();
  }
  // a tap on a touch screen: the composer must not take the focus, or the
  // on-screen keyboard comes up after each answer
  for (const which of only ? [] : ["summary", "rule"]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 640 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.goto(`${base}?${new URLSearchParams({ case: which, lang: "en", skin: "daylight", width: "390" })}`, { waitUntil: "load" });
    await page.locator("[data-approval-actions] button").last().tap();
    await page.waitForTimeout(500);
    console.log(`focus after a tap (${which}):`, await page.evaluate(() => document.activeElement?.tagName));
    await context.close();
  }
  await browser.close();
} finally {
  vite.kill("SIGTERM");
}
