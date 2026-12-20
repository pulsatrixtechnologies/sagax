#!/usr/bin/env node
/**
 * The accent of a 1:1 conversation on the reference design's theme (#8695),
 * headless: a conversation and a question card (src/gallery/interface-layouts.html)
 * for each accent value, two bots of different colours, light and dark; the
 * row of Settings > Appearance (src/gallery/personalize-rows.html); and the
 * default layout, which must not move. Each shot notes the colours the
 * browser computed for the person's bubble and the card, with their contrast.
 *
 *   node scripts/capture/chat-accent.mjs [--out DIR] [--port N] [--before]
 *
 * --before: only the shots a tree without the accent can draw (no accent value, no row).
 * SAGAX_CHROMIUM overrides the Chrome binary; the window is never shown.
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const before = process.argv.includes("--before");
const outDir = resolve(arg("--out", join(here, "docs", "screenshots", "chat-accent", before ? "before" : "after")));
const port = Number(arg("--port", "5397"));
if (port === 5173) throw new Error("port 5173 is never used");
const chrome = process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const schemes = [["light", "reference-light"], ["dark", "reference-dark"]];
const chats = before
  ? schemes.flatMap(([theme, skin]) => ["blue", "orange"].map((color) => ({ name: `chat-grok-${theme}-${color}`, layout: "grok", skin, theme, color })))
  : schemes.flatMap(([theme, skin]) => ["blue", "orange"].flatMap((color) => ["bot", "black"].map((accent) => ({ name: `chat-grok-${theme}-${color}-${accent}`, layout: "grok", skin, theme, color, accent }))));
// the default layout on its own skins, with the accent set to black on the after side: nothing may follow it
const defaults = [["dark", "pulsatrix"], ["light", "daylight"]].map(([theme, skin]) => ({ name: `chat-default-${theme}`, layout: "sagax", skin, theme, color: "blue", accent: before ? undefined : "black" }));
const rows = before ? [] : [["light", "reference-light"], ["dark", "reference-dark"], ["dark", "pulsatrix"]].map(([theme, skin]) => ({ name: `settings-${skin}`, skin, theme }));

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`gallery did not start at ${url}`);
}

/** The colours the browser computed, with the WCAG contrast of each pair. */
function readColours() {
  const channel = (v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  // the browser gives a mixed colour in another space: a canvas pixel says it in sRGB
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const parse = (value) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    // the pixel is not premultiplied: its channels are the colour's own
    return [r, g, b, a / 255];
  };
  // a translucent ink is laid over the fill before it is measured
  const over = (ink, fill) => { const [r, g, b, a] = parse(ink); const f = parse(fill); return [r, g, b].map((v, i) => v * a + f[i] * (1 - a)); };
  const lum = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  const ratio = (ink, fill) => { const [x, y] = [lum(over(ink, fill)), lum(parse(fill))].sort((m, n) => n - m); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  const pair = (node) => {
    if (!node) return null;
    const style = getComputedStyle(node);
    return { fill: style.backgroundColor, ink: style.color, contrast: ratio(style.color, style.backgroundColor) };
  };
  const card = document.querySelector("[data-pinned-waiting], [data-ask-card], [data-chat-card]");
  const cardFill = card ? getComputedStyle(card).backgroundColor : null;
  // the weakest text of the card against its fill: every element that holds text of its own, and a field's placeholder
  let weakest = null;
  if (card) {
    for (const node of card.querySelectorAll("*")) {
      const own = [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim());
      const inks = own ? [[getComputedStyle(node).color, node.textContent.trim().slice(0, 40)]] : [];
      if (node.matches("textarea, input") && node.placeholder) inks.push([getComputedStyle(node, "::placeholder").color, `placeholder: ${node.placeholder.slice(0, 40)}`]);
      for (const [ink, text] of inks) {
        // a text on a surface of its own (a key cap, a button) is measured on that surface
        let ground = node;
        while (ground !== card && parse(getComputedStyle(ground).backgroundColor)[3] === 0) ground = ground.parentElement;
        const fill = getComputedStyle(ground).backgroundColor;
        const solid = parse(fill)[3] < 1 ? `rgb(${over(fill, cardFill).join(",")})` : fill;
        const contrast = ratio(ink, solid);
        if (!weakest || contrast < weakest.contrast) weakest = { text, ink, fill: solid, contrast };
      }
    }
  }
  const clipped = [...document.querySelectorAll("[data-chat-bubble], [data-pinned-waiting], [data-ask-card]")].filter((node) => node.scrollWidth > node.clientWidth + 1).length;
  return {
    skin: document.documentElement.dataset.skin ?? null,
    bubble: pair(document.querySelector("[data-chat-bubble].bg-bubble-user")),
    card: pair(card),
    weakest,
    row: document.querySelector('[data-settings-row="chatAccent"]')?.textContent?.replace(/\s+/g, " ").trim() ?? null,
    clipped,
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
  };
}

const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
const notes = [];
try {
  const origin = `http://127.0.0.1:${port}/src/gallery`;
  await waitForServer(`${origin}/interface-layouts.html`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const shoot = async (shot, url, ready, size) => {
    const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, locale: "en-CA", colorScheme: shot.theme, reducedMotion: "reduce" });
    if (shot.accent) await context.addInitScript((accent) => localStorage.setItem("sagax.chatAccent.v1", accent), shot.accent);
    const page = await context.newPage();
    // the rows' gallery draws on an empty store: no server answers it
    if (shot.layout === undefined) await page.route("**/api/**", (route) => route.abort());
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForSelector(ready, { timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500);
    const note = { file: `${shot.name}.png`, ...shot, dom: await page.evaluate(readColours), errors };
    await page.screenshot({ path: join(outDir, note.file), fullPage: false });
    console.log(note.file, JSON.stringify({ ...note.dom, errors }));
    notes.push(note);
    await context.close();
  };
  for (const shot of [...defaults, ...chats]) {
    await shoot(shot, `${origin}/interface-layouts.html?layout=${shot.layout}&screen=chat&lang=en&skin=${shot.skin}&color=${shot.color}&card=question`, "[data-interface-layouts-ready]", { width: 1180, height: 820 });
  }
  for (const shot of rows) {
    await shoot(shot, `${origin}/personalize-rows.html?group=conversation&lang=en&skin=${shot.skin}`, "[data-gallery-personalize]", { width: 760, height: 300 });
  }
  await writeFile(join(outDir, "capture.json"), JSON.stringify(notes, null, 2) + "\n");
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
