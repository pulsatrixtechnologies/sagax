#!/usr/bin/env node
/**
 * Captures for #10166 and #10177: the players, the diagram and the tools of a
 * message, in the real conversation of src/gallery/interface-layouts.html
 * (&tools=1). Each shot is one message, scrolled to the middle of the window,
 * and prints what it measured. Headless Chrome only; no address outside the
 * page is reached, the pictures and titles of a video are answered here.
 *
 *   node scripts/capture/chat-video-tools.mjs --out DIR [--port N] [--only SUBSTRING]
 *
 * SAGAX_CHROMIUM overrides the Chrome binary.
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "chat-video-tools-10166-10177")));
const port = Number(arg("--port", "5397"));
if (port === 5173) throw new Error("port 5173 is never used");
const chrome = process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const only = arg("--only", "");

// the skins each preset wears (src/lib/interface-presets.ts)
const families = { sagax: "sagax", claude: "claude", grok: "reference", dots: "dots" };
const messages = { youtube: "tool0", expired: "tool1", video: "tool2", audio: "tool3", diagram: "tool4", table: "tool5", live: "tool6", voice: "voice", last: "last" };
const shots = [];
for (const width of [390, 768, 1440]) {
  for (const layout of ["sagax", "claude", "grok", "dots"]) {
    for (const theme of ["light", "dark"]) {
      for (const [part, id] of Object.entries(messages)) shots.push({ name: `${width}-${layout}-${theme}-${part}`, width, layout, theme, id });
      for (const [part, id] of [["customize", "tool0"], ["customize-video", "tool2"], ["customize-last", "last"]]) {
        shots.push({ name: `${width}-${layout}-${theme}-${part}`, width, layout, theme, id, customize: true });
      }
      if (width === 768) for (const part of ["audio", "table"]) shots.push({ name: `mouse768-${layout}-${theme}-${part}`, width, layout, theme, id: messages[part], mouse: true });
    }
  }
}

/** What the issues name, read in the page: controls below 44px on a touch
 * screen, controls and text cut by the window or by their own card. */
function measure(id) {
  const row = document.querySelector(`[data-mid="${id}"]`);
  if (!row) return { missing: id };
  const box = (node) => { const r = node.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const seen = [...row.querySelectorAll("button, input[type=range], a.vpc-chip")].filter((n) => n.getClientRects().length && getComputedStyle(n).visibility !== "hidden");
  const name = (n) => n.getAttribute("aria-label") ?? n.textContent.trim().slice(0, 40);
  const bubble = row.querySelector("[data-chat-bubble]");
  return {
    small: seen.filter((n) => n.getBoundingClientRect().height < 43.5).map((n) => `${name(n)} ${box(n).w}x${box(n).h}`),
    outside: seen.filter((n) => n.getBoundingClientRect().right > innerWidth + 1).map(name),
    bubble: bubble && box(bubble),
    overflow: bubble && bubble.scrollWidth > bubble.clientWidth + 1,
    pageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
    cardShadow: row.querySelector(".vpc-card") && getComputedStyle(row.querySelector(".vpc-card")).boxShadow,
  };
}

const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#33506b"/><stop offset="1" stop-color="#7a5a8c"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/></svg>`;
const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
try {
  const base = `http://127.0.0.1:${port}/src/gallery/interface-layouts.html`;
  for (let tries = 0; ; tries += 1) {
    if (await fetch(base).then((res) => res.ok, () => false)) break;
    if (tries > 200) throw new Error("the gallery did not start");
    await new Promise((r) => setTimeout(r, 400));
  }
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  let last;
  let context;
  let page;
  let warm = false;
  for (const shot of shots.filter((s) => only.split(",").some((part) => s.name.startsWith(part)))) {
    const key = `${shot.width}-${shot.layout}-${shot.theme}-${Boolean(shot.customize)}-${Boolean(shot.mouse)}`;
    if (key !== last) {
      await context?.close();
      last = key;
      const touch = shot.width < 1000 && !shot.mouse;
      context = await browser.newContext({ viewport: { width: shot.width, height: shot.width === 390 ? 844 : 900 }, deviceScaleFactor: 2, isMobile: touch, hasTouch: touch, locale: "fr-CA", colorScheme: shot.theme });
      page = await context.newPage();
      page.on("pageerror", (error) => console.log("  page error", String(error.message ?? error)));
      await page.route((url) => url.protocol.startsWith("http") && url.hostname !== "127.0.0.1", (route) => {
        const url = route.request().url();
        if (url.includes("oembed")) return route.fulfill({ json: { title: "Formation complète : comment trier, attribuer et fermer un billet sans rien oublier", author_name: "Centre de services" }, headers: { "access-control-allow-origin": "*" } });
        if (url.includes("ytimg")) return route.fulfill({ contentType: "image/svg+xml", body: picture });
        return route.abort();
      });
      for (let tries = 1; ; tries += 1) {
        try {
          await page.goto(`${base}?layout=${shot.layout}&screen=chat&lang=fr&skin=${families[shot.layout]}-${shot.theme}&tools=1&page=closed${shot.customize ? "&customize=1" : ""}`, { waitUntil: "commit", timeout: 60_000 });
          await page.waitForSelector("[data-interface-layouts-ready]", { timeout: 120_000 });
          await page.evaluate(() => document.fonts.ready);
          await page.waitForSelector('[data-mid="last"]', { state: "attached", timeout: 60_000 });
          // Vite reloads the page once when it finds a dependency it had not bundled yet
          await page.waitForTimeout(warm ? 500 : 9000);
          await page.waitForSelector('[data-mid="last"]', { state: "attached", timeout: 60_000 });
          warm = true;
          break;
        } catch (error) {
          // a busy machine: the page is asked again, twice
          if (tries === 3) throw error;
        }
      }
      await page.waitForTimeout(2500);
    }
    // the list draws only the rows near the window: walk it up to the message
    await page.evaluate(async (id) => {
      const row = () => document.querySelector(`[data-mid="${id}"] > *`);
      const pane = document.querySelector("[data-transcript-viewport]");
      if (!row() && pane) {
        for (let top = pane.scrollHeight; top >= 0 && !row(); top -= 300) {
          pane.scrollTop = top;
          await new Promise((r) => setTimeout(r, 60));
        }
      }
      row()?.scrollIntoView({ block: "center" });
      await new Promise((r) => setTimeout(r, 300));
      row()?.scrollIntoView({ block: "center" });
    }, shot.id);
    if (shot.width >= 1000 || shot.mouse) {
      await page.locator(`[data-mid="${shot.id}"] [data-chat-bubble]`).first().hover({ timeout: 3000, position: { x: 8, y: 8 } }).catch(() => {});
    }
    await page.waitForTimeout(500);
    console.log(shot.name, JSON.stringify(await page.evaluate(measure, shot.id)));
    await page.screenshot({ path: join(outDir, `${shot.name}.png`) });
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  vite.kill("SIGTERM");
  // a page that still holds a player can keep the browser from closing
  await Promise.race([browser?.close(), new Promise((r) => setTimeout(r, 5000))]);
  process.exit();
}
