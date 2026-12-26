#!/usr/bin/env node
/**
 * #10221: Settings > Bot (voice row), Usage (breakdown tabs), Account (email)
 * and the bot profile's tabs, French, long values, headless Chrome.
 * Prints what runs out of its card or of the screen.
 * Save outside the repository: Vite reloads the page when a picture lands in it.
 * Usage: node scripts/capture/phone-width-rows.mjs [--out DIR] [--port N] [--prefix before|after] [--widths 390,1440]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : fallback; };
const outDir = resolve(arg("--out", join(tmpdir(), "phone-width-rows")));
const port = Number(arg("--port", "5347"));
const prefix = arg("--prefix", "after");
const widths = arg("--widths", "390,1440").split(",").map(Number);
const base = `http://127.0.0.1:${port}/src/gallery`;
const SCENES = [
  { id: "voice", url: "settings-pages.html?section=bot&providers=1&long=1", focus: "[data-voice-provider-test]" },
  { id: "usage", url: "settings-pages.html?section=usage&usage=three", focus: "[data-usage-segments]" },
  { id: "usage-last", url: "settings-pages.html?section=usage&usage=three", focus: "[data-usage-segments]", pick: "[data-usage-segments] button:last-child" },
  { id: "account", url: "settings-pages.html?section=account&long=1", focus: "[data-settings-card='general.account']" },
  { id: "account-org", url: "settings-pages.html?section=account&long=1&org=1", focus: "[data-settings-card='general.account']" },
  { id: "profile", url: "bot-profile.html?section=overview", focus: "[data-bot-profile-tabs]" },
];

const vite = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: root, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } });
let browser;
try {
  for (let tries = 0; ; tries += 1) {
    try { if ((await fetch(`${base}/settings-pages.html`)).ok) break; } catch { /* not up yet */ }
    if (tries > 240) throw new Error("the gallery did not start");
    await new Promise((done) => setTimeout(done, 500));
  }
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  for (const width of widths) for (const [label, skin] of [["light", "pulsatrix-light"], ["dark", "pulsatrix"]]) for (const scene of SCENES) {
    const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(90_000);
    await page.goto(`${base}/${scene.url}&skin=${skin}&lang=fr`);
    const focus = page.locator(scene.focus).first();
    await focus.waitFor();
    await focus.evaluate((node) => node.scrollIntoView({ block: "center" }));
    if (scene.pick) await page.locator(scene.pick).click();
    await page.waitForTimeout(900);
    const seen = await focus.evaluate((node) => {
      const cut = [...(node.matches("button") ? [node] : node.querySelectorAll("button, input[type=email]"))].map((item) => {
        const at = item.getBoundingClientRect();
        return { text: (item.textContent || item.value || item.ariaLabel || "").trim().slice(0, 30), left: Math.round(at.left), right: Math.round(at.right), top: Math.round(at.top), over: item.scrollWidth > item.clientWidth ? getComputedStyle(item).textOverflow : undefined };
      });
      return { screen: innerWidth, items: cut };
    });
    console.log(prefix, scene.id, width, label, JSON.stringify(seen));
    await page.screenshot({ path: join(outDir, `${prefix}-${scene.id}-${label}-${width}.png`) });
    await page.close();
  }
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
