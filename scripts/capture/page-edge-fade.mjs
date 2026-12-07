#!/usr/bin/env node
/**
 * Headless screenshots of an app opened as a page (M-20261207-049): the fade
 * under its floating top bar and above its bottom edge, the same fade a bot's
 * chat has under its header and above its composer (ChatEdgeFade), beside
 * that chat for comparison. Headless Chrome only: no window is shown, nothing
 * is clicked on the screen.
 *
 * The app is a synthetic one whose tabs sit at the very top of its document
 * (served here for every /pages/preview/ address), so whatever the bar does
 * to the app's first row shows. Each shot is taken with the app at its top,
 * then scrolled, so its cards pass under the bar's fade.
 *
 *   chat-*      the real ChatView (gallery page-chat-real), no page open: the
 *               chat's own fades, the reference;
 *   stage-*     the app opened from that conversation, over it, with the
 *               docked composer;
 *   myapps-*    the app opened from My apps (gallery page-samples, &app=);
 *   window-*    the app in a window of its own (gallery page-viewer,
 *               &window=1): its bar is a row above the app (M-20261207-027).
 *
 * Each shot probes what a click at the top and the bottom of the app reaches
 * (elementFromPoint must be the app's frame), clicks the app's first tab at
 * its place (the app records it), measures the bar, the frame and each fade,
 * and writes it all to run.json.
 *
 * Usage: node scripts/capture/page-edge-fade.mjs --out DIR [--prefix before|after] [--port N] [--only NAME_PREFIX]
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : fallback; };
const outDir = resolve(arg("--out", join(tmpdir(), "sagax-captures", "page-edge-fade")));
const prefix = arg("--prefix", "after");
const port = Number(arg("--port", "5341"));
const only = arg("--only", "");
const chrome = process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** A synthetic app: its tabs at the very top of its document, then cards
 * enough to scroll. Every click on a tab is recorded in window.__clicks. */
function appDocument(dark) {
  const ground = dark ? "#121417" : "#ffffff";
  const card = dark ? "#1b1f24" : "#f5f6f8";
  const ink = dark ? "#e9ecf1" : "#14171c";
  const quiet = dark ? "#9aa3ad" : "#5b6470";
  const line = dark ? "#2b3138" : "#dfe3e8";
  const accent = dark ? "#7aa7ff" : "#2d5bd7";
  const tabs = ["Aperçu 12", "Tâches 48", "Calendrier", "Notes 3", "Équipe 6"];
  const cards = Array.from({ length: 40 }, (_, i) => `<article class="card"><h3>${["Lot", "Jalon", "Revue", "Livrable", "Atelier", "Suivi"][i % 6]} ${i + 1}</h3><p>Tâche synthétique du tableau Nimbus, échéance dans ${3 + i} jours.</p><b>${20 + i * 3} %</b></article>`).join("");
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="color-scheme" content="${dark ? "dark" : "light"}">
<style>
html,body{margin:0}
body{font:14px/1.5 system-ui,-apple-system,sans-serif;background:${ground};color:${ink}}
nav{display:flex;gap:2px;padding:6px 16px 0;border-bottom:1px solid ${line}}
nav button{border:0;background:none;color:${quiet};padding:8px 12px 9px;font:600 13px/1.2 system-ui,sans-serif;border-bottom:2px solid transparent;cursor:pointer}
nav button[aria-selected=true]{color:${ink};border-bottom-color:${accent}}
h1{margin:16px 16px 4px;font-size:22px}
.lead{margin:0 16px 12px;color:${quiet}}
main{padding:0 16px 24px;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.card{border:1px solid ${line};border-radius:12px;padding:12px 14px;background:${card}}
.card h3{margin:0 0 4px;font-size:14px}.card p{margin:0 0 6px;color:${quiet}}.card b{color:${accent}}
#end{grid-column:1/-1;margin:8px 0 0;font-weight:600}
</style></head><body>
<nav role="tablist">${tabs.map((tab, i) => `<button type="button" role="tab" aria-selected="${i === 0}">${tab}</button>`).join("")}</nav>
<h1>Tableau Nimbus</h1><p class="lead">Données synthétiques : six personnes, quarante-huit tâches.</p>
<main>${cards}<p id="end">Fin du tableau synthétique.</p></main>
<script>window.__clicks=[];for(const b of document.querySelectorAll("[role=tab]"))b.addEventListener("click",()=>{for(const o of document.querySelectorAll("[role=tab]"))o.setAttribute("aria-selected",String(o===b));window.__clicks.push(b.textContent)});</script>
</body></html>`;
}

const schemes = [
  { scheme: "light", skin: "daylight" },
  { scheme: "dark", skin: "pulsatrix" },
];
const shots = schemes.flatMap(({ scheme, skin }) => [
  { name: `chat-${scheme}`, skin, dark: scheme === "dark", gallery: "page-chat-real", open: false },
  { name: `stage-${scheme}`, skin, dark: scheme === "dark", gallery: "page-chat-real", open: true },
  { name: `stage-${scheme}-scrolled`, skin, dark: scheme === "dark", gallery: "page-chat-real", open: true, scroll: 150 },
  { name: `myapps-${scheme}`, skin, dark: scheme === "dark", gallery: "page-samples", open: true },
  { name: `myapps-${scheme}-scrolled`, skin, dark: scheme === "dark", gallery: "page-samples", open: true, scroll: 150 },
  { name: `window-${scheme}`, skin, dark: scheme === "dark", gallery: "page-viewer", open: true },
]);

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 400));
  }
  throw new Error(`gallery did not start at ${url}`);
}

/** The bar, the frame, each fade, and what a click at the app's top and
 * bottom edges reaches. Runs in the gallery page. */
function measure() {
  const round = (box) => (box ? { top: Math.round(box.top), bottom: Math.round(box.bottom), left: Math.round(box.left), width: Math.round(box.width), height: Math.round(box.height) } : null);
  const surface = document.querySelector("[data-page-surface]");
  const frame = surface?.querySelector("[data-page-viewer-frame]");
  const header = surface?.querySelector("[data-page-header]");
  const chatHeader = document.querySelector("[data-chat-header-bar]");
  const fades = [...document.querySelectorAll("[data-chat-edge-fade]")]
    .filter((node) => node.getClientRects().length > 0 && getComputedStyle(node).display !== "none")
    .map((node) => ({ edge: node.getAttribute("data-chat-edge-fade"), onPage: Boolean(surface?.contains(node)), box: round(node.getBoundingClientRect()), pointerEvents: getComputedStyle(node).pointerEvents }));
  const at = frame?.getBoundingClientRect();
  const hit = (y) => {
    if (!at) return null;
    const top = document.elementFromPoint(at.left + at.width / 2, y);
    return top === frame ? "the app" : `${top?.tagName.toLowerCase() ?? "nothing"}${top?.getAttribute("data-chat-edge-fade") ? ` (fade ${top.getAttribute("data-chat-edge-fade")})` : ""}`;
  };
  // the bar's controls still catch the pointer over the fade's band
  const control = (selector) => {
    const element = surface?.querySelector(selector);
    const box = element?.getBoundingClientRect();
    if (!box || box.width === 0) return null;
    return Boolean(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest(selector));
  };
  return {
    barControlsReachable: { close: control("[data-page-close]"), title: control("[data-page-title]"), share: control("[data-page-share]") },
    bar: round(header?.getBoundingClientRect()),
    chatHeader: round(chatHeader?.getBoundingClientRect()),
    frame: round(at),
    fades,
    clickAtAppTop: at ? hit(at.top + 6) : null,
    clickAtAppBottom: at ? hit(at.bottom - 6) : null,
    viewport: { width: innerWidth, height: innerHeight },
  };
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
const notes = [];
try {
  const base = `http://127.0.0.1:${port}/src/gallery`;
  await waitForServer(`${base}/page-chat-real.html`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  for (const shot of shots.filter((entry) => !only || entry.name.startsWith(only))) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: shot.dark ? "dark" : "light" });
    page.setDefaultTimeout(120_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.message ?? error)));
    await page.route("**/pages/preview/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: appDocument(shot.dark) }));
    const note = { file: `${prefix}-${shot.name}.png`, ...shot };
    if (shot.gallery === "page-chat-real") {
      await page.goto(`${base}/page-chat-real.html?skin=${shot.skin}&lang=fr`, { waitUntil: "networkidle", timeout: 180_000 });
      await page.waitForSelector("[data-gallery-page-chat-real] [data-composer-dock] textarea");
      await page.waitForSelector("[data-page-card] [data-page-open]:not([disabled])");
      if (shot.open) {
        await page.evaluate(() => document.querySelector("[data-page-card]")?.scrollIntoView({ block: "center" }));
        await page.focus("[data-page-card] [data-page-open]");
        await page.keyboard.press("Enter");
        await page.waitForSelector("[data-page-panel] iframe");
      } else {
        // the chat at the middle of its transcript: rows pass under the
        // header and the composer, as the app's rows pass under its bar
        await page.evaluate(() => {
          const scroller = document.querySelector("[data-virtual-root]");
          if (!scroller) return;
          scroller.scrollTop = Math.round((scroller.scrollHeight - scroller.clientHeight) / 2);
          // one reply's words in the header's fade, as the app's rows are
          const words = [...scroller.querySelectorAll("[role=log] *")].find((node) => node.children.length === 0 && /^(Réponse|Reply) \d/.test(node.textContent ?? "") && node.getBoundingClientRect().top > 120);
          if (words) scroller.scrollTop += Math.round(words.getBoundingClientRect().top - 60);
        });
      }
    } else if (shot.gallery === "page-samples") {
      await page.goto(`${base}/page-samples.html?skin=${shot.skin}&lang=fr&app=galleryPage0001`, { waitUntil: "networkidle", timeout: 180_000 });
      await page.waitForSelector("[data-my-apps-open-app] iframe[data-page-viewer-frame]");
    } else {
      await page.goto(`${base}/page-viewer.html?skin=${shot.skin}&lang=fr&window=1`, { waitUntil: "networkidle", timeout: 180_000 });
      await page.waitForSelector("iframe[data-page-viewer-frame]");
      // the own window's bar shows while the pointer is over the window (#2336)
      await page.mouse.move(640, 400);
    }
    if (shot.open) {
      // the open app's frame, never a card's thumbnail
      const app = async () => (await page.$("[data-page-surface] iframe[data-page-viewer-frame]"))?.contentFrame();
      for (let i = 0; i < 100 && !(await (await app())?.$("nav [role=tab]")); i += 1) await page.waitForTimeout(100);
      await page.waitForTimeout(500);
      const frame = await app();
      // a click on the app's second tab at its place on the screen
      const box = await (await frame.$("nav [role=tab]:nth-child(2)")).boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(150);
      note.tabClick = { at: { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }, reached: await frame.evaluate(() => window.__clicks.slice()) };
      // back to the first tab, as the app opens
      await frame.evaluate(() => document.querySelector("nav [role=tab]")?.click());
      if (shot.scroll) await frame.evaluate((y) => scrollTo(0, y), shot.scroll);
      await page.mouse.move(640, 400);
      await page.waitForTimeout(300);
    } else {
      await page.waitForTimeout(400);
    }
    note.layout = await page.evaluate(measure);
    note.errors = errors;
    await page.screenshot({ path: join(outDir, note.file), fullPage: false });
    notes.push(note);
    console.log(JSON.stringify({ file: note.file, tabClick: note.tabClick ?? null, ...note.layout, errors }));
    await page.close();
  }
  await writeFile(join(outDir, `${prefix}-run.json`), `${JSON.stringify(notes, null, 2)}\n`);
} finally {
  await browser?.close();
  vite.kill();
}
