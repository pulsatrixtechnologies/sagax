#!/usr/bin/env node
/**
 * Captures of the conversation's charts, diagrams and cards at phone widths and
 * on a wide window (#10173, #10174), in the real conversation of
 * src/gallery/interface-layouts.html (?set=<name>), light and dark. The window
 * is as tall as its rows, so one picture holds the whole set. Synthetic data
 * only. Headless Chrome: no window opens.
 *
 *   node scripts/capture/chat-phone-cards.mjs --out DIR [--sets a,b] [--widths 320,390,1440]
 *     [--layouts sagax,dots] [--themes light,dark] [--lang fr] [--port N] [--scale N]
 */
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(root, "docs", "screenshots", "chat-phone-10173-10174")));
const port = Number(arg("--port", "5396"));
if (port === 5173) throw new Error("port 5173 is never used");
const list = (name, fallback) => arg(name, fallback).split(",");
const sets = list("--sets", "charts,diagrams,consent,settled,x,email,purchase,calls,images,records");
const widths = list("--widths", "320,390,1440").map(Number);
const layouts = list("--layouts", "sagax");
const themes = list("--themes", "light,dark");
const lang = arg("--lang", "fr");
const scale = Number(arg("--scale", "2"));
const SKINS = { sagax: { light: "daylight", dark: "pulsatrix" }, grok: { light: "reference-light", dark: "reference-dark" }, claude: { light: "claude-light", dark: "claude-dark" }, dots: { light: "dots-light", dark: "dots-dark" } };

/** A stored picture of the size its name says, so the tiles hold real shapes. */
const picture = (width, height, index) => {
  const hue = (index * 57) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="hsl(${hue} 45% 55%)"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="hsl(${hue} 45% 80%)"/><rect x="12" y="12" width="${width - 24}" height="${height - 24}" fill="none" stroke="white" stroke-width="24"/></svg>`;
};

// its own cache of prepared packages: node_modules may be shared by several checkouts
const { createServer } = await import("vite");
const vite = await createServer({ root, configFile: join(root, "vite.gallery.config.ts"), cacheDir: join(tmpdir(), "sagax-chat-phone-vite"), logLevel: "error", server: { host: "127.0.0.1", port, strictPort: true } });
await vite.listen();
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/interface-layouts.html`;
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const width of widths) for (const theme of themes) for (const layout of layouts) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: scale, ...(width < 700 ? { isMobile: true, hasTouch: true } : {}), locale: `${lang}-CA`, colorScheme: theme });
    await context.route(/photo-\d+x\d+-\d+\.png/, (route) => {
      const [, w, h, n] = /photo-(\d+)x(\d+)-(\d+)\.png/.exec(decodeURIComponent(route.request().url()));
      return route.fulfill({ contentType: "image/svg+xml", body: picture(Number(w), Number(h), Number(n)) });
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => console.log("  page error:", String(error.message ?? error).slice(0, 200)));
    for (const set of sets) {
      const drawings = { diagrams: 3, kinds: 10 }[set] ?? 0;
      const name = `${set}-${layout}-${width}-${theme}.png`;
      // a row far below the window is not drawn: the diagrams start in a tall one
      await page.setViewportSize({ width, height: drawings ? 6000 : 900 });
      await page.goto(`${base}?layout=${layout}&screen=chat&lang=${lang}&skin=${SKINS[layout][theme]}&set=${set}`, { waitUntil: "load", timeout: 240_000 });
      await page.waitForSelector("[data-interface-layouts-ready]", { timeout: 60_000 });
      if (drawings) await page.waitForFunction((count) => document.querySelectorAll("[data-mermaid-fit]").length >= count, drawings, { timeout: 60_000 }).catch(() => console.log("  a diagram did not draw"));
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(700);
      if (drawings) await page.setViewportSize({ width, height: 900 }).then(() => page.waitForTimeout(500));
      // rows are measured as they come on screen, so the window grows until nothing is left to scroll
      for (let height = 900, tries = 0; tries < 6; tries += 1) {
        const grow = await page.evaluate(() => {
          const scroller = document.querySelector("[data-mid]")?.closest("[class*=overflow-y]");
          return scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
        });
        if (grow <= 0) break;
        height = Math.min(6000, height + grow);
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(500);
      }
      const facts = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - innerWidth,
        cut: [...document.querySelectorAll("[data-mid] *, [data-outbound-card] *, [data-ask-card] *, [data-cw-widget] *")]
          .filter((node) => node.childElementCount === 0 && node.textContent.trim() && getComputedStyle(node).textOverflow === "ellipsis" && node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.textContent.trim().slice(0, 60)),
      }));
      await page.screenshot({ path: join(outDir, name) });
      console.log(name, JSON.stringify(facts));
    }
    await context.close();
  }
} finally {
  await browser?.close();
  // the page's sockets may keep the server closing for minutes: the work is done
  await Promise.race([vite.close(), new Promise((done) => setTimeout(done, 3_000))]);
}
process.exit(process.exitCode ?? 0);
