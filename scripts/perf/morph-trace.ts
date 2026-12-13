#!/usr/bin/env -S node --experimental-strip-types
// Headless frame times for the five in-app morphs (D-20261210-041).
// Durations and curves are read from src/styles.css. The fixture only places
// a card and its window, then runs the same view-transition rules the app uses.
// Pass --app to also trace the real gallery interactions against synthetic data.
// SAGAX_MORPH_OUT overrides the default capture directory, proof/captures/morph.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { traceAppMorphs } from "./morph-app-trace.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = resolve(process.env.SAGAX_MORPH_OUT ?? join(ROOT, "proof/captures/morph"));
const BUDGET_MS = 16.7;

const SCENES = [
  { id: "page-card", label: "Field notes", ink: "#1d4e89", from: { x: 48, y: 430, w: 300, h: 92, img: 64 }, to: { x: 40, y: 36, w: 880, h: 568, img: 220 } },
  { id: "record", label: "Ticket 481516", ink: "#8a4b08", from: { x: 72, y: 210, w: 168, h: 36, img: 20 }, to: { x: 140, y: 48, w: 680, h: 520, img: 72 } },
  { id: "pinned-page", label: "Pinned brief", ink: "#0f6b4c", from: { x: 220, y: 12, w: 150, h: 32, img: 18 }, to: { x: 40, y: 36, w: 880, h: 568, img: 180 } },
  { id: "library", label: "Site map", ink: "#5b3a8c", from: { x: 620, y: 160, w: 180, h: 148, img: 100 }, to: { x: 40, y: 36, w: 880, h: 568, img: 240 } },
  { id: "bot", label: "Nova", ink: "#8c2f4a", from: { x: 12, y: 96, w: 248, h: 52, img: 36 }, to: { x: 280, y: 32, w: 640, h: 560, img: 168 } },
] as const;

function themeSource(css: string): string {
  const start = css.indexOf("@theme static {");
  const end = start < 0 ? -1 : css.indexOf("\n}", start);
  if (start < 0 || end < start) throw new Error("theme block missing from src/styles.css");
  return css.slice(start, end);
}

function token(css: string, name: string): string {
  const match = themeSource(css).match(new RegExp(`${name}:\\s*([^;]+);`));
  if (!match?.[1]) throw new Error(`missing token ${name}`);
  return match[1].trim();
}

function morphBlock(css: string): string {
  const start = css.indexOf('html[data-morph="open"]:not([data-morph-kind="record"])');
  const end = css.indexOf("/* Legacy background-position sheen");
  if (start < 0 || end < start) throw new Error("morph rules missing from src/styles.css");
  return css.slice(start, end);
}

function pageHtml(rules: string, rootVars: string): string {
  return `<!doctype html>
<html data-theme="light">
<head>
<meta charset="utf-8" />
<style>
:root { ${rootVars} }
body { margin: 0; width: 960px; height: 640px; overflow: hidden; font: 15px/1.3 system-ui, sans-serif; }
html[data-theme="light"] body { background: #f3f3f4; color: #1a1a1a; }
html[data-theme="dark"] body { background: #111111; color: #f3f3f3; }
[hidden] { display: none !important; }
.card, .window { position: absolute; box-sizing: border-box; overflow: hidden; border-radius: 12px; }
html[data-theme="light"] .card, html[data-theme="light"] .window { background: #ffffff; }
html[data-theme="dark"] .card, html[data-theme="dark"] .window { background: #1b1b1b; }
.card { display: flex; gap: 10px; align-items: center; padding: 8px; }
.window { display: flex; flex-direction: column; }
.shot { display: block; object-fit: cover; }
.card .shot { width: var(--img); height: var(--img); border-radius: 8px; flex: none; }
.window .shot { width: 100%; height: var(--img); }
.card .title { font-size: 15px; font-weight: 650; }
.window .title { font-size: 28px; font-weight: 650; padding: 16px 18px 0; }
.body { padding: 8px 18px 18px; }
${rules}
</style>
</head>
<body>
<div id="list" hidden><div class="card" id="neighbor"><span class="title">Other</span></div></div>
<div class="card" id="source"><img class="shot" alt="" /><span class="title"></span></div>
<div class="window" id="dest" hidden><img class="shot" alt="" /><div class="title"></div><p class="body">Morning checks, written once.</p></div>
<aside id="panel" hidden><p class="body">Panel</p></aside>
<script>
const source = document.getElementById("source");
const dest = document.getElementById("dest");
function svg(color) {
  const body = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="' + color + '"/></svg>';
  return "data:image/svg+xml," + encodeURIComponent(body);
}
function place(node, box) {
  node.style.left = box.x + "px";
  node.style.top = box.y + "px";
  node.style.width = box.w + "px";
  node.style.height = box.h + "px";
  node.style.setProperty("--img", box.img + "px");
}
function untag(node) {
  node.style.removeProperty("view-transition-name");
  node.style.removeProperty("view-transition-class");
  for (const kid of node.querySelectorAll("[style]")) {
    kid.style.removeProperty("view-transition-name");
    kid.style.removeProperty("view-transition-class");
  }
}
function tag(node, id) {
  const safe = id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  node.style.setProperty("view-transition-name", "morph-surface-" + safe);
  node.style.setProperty("view-transition-class", "morph-surface");
  const title = node.querySelector(".title");
  const image = node.querySelector(".shot");
  title.style.setProperty("view-transition-name", "morph-title-" + safe);
  title.style.setProperty("view-transition-class", "morph-title");
  image.style.setProperty("view-transition-name", "morph-image-" + safe);
  image.style.setProperty("view-transition-class", "morph-image");
}
function prepare(scene, theme) {
  document.documentElement.dataset.theme = theme;
  delete document.documentElement.dataset.morph;
  delete document.documentElement.dataset.morphKind;
  source.hidden = false;
  dest.hidden = true;
  untag(source);
  untag(dest);
  place(source, scene.from);
  place(dest, scene.to);
  const url = svg(scene.ink);
  for (const img of document.querySelectorAll(".shot")) img.src = url;
  for (const title of document.querySelectorAll(".title")) title.textContent = scene.label;
}
function namesOn(node) {
  const title = node.querySelector(".title");
  const image = node.querySelector(".shot");
  return {
    surface: node.style.getPropertyValue("view-transition-name"),
    title: title.style.getPropertyValue("view-transition-name"),
    image: image.style.getPropertyValue("view-transition-name"),
  };
}
async function play(scene, direction) {
  if (typeof document.startViewTransition !== "function") throw new Error("no view transitions");
  const from = direction === "open" ? source : dest;
  const to = direction === "open" ? dest : source;
  from.hidden = false;
  to.hidden = true;
  untag(from);
  untag(to);
  tag(from, scene.id);
  document.documentElement.dataset.morph = direction;
  document.documentElement.dataset.morphKind = scene.id;
  const gaps = [];
  let last = 0;
  let stop = false;
  const tick = (time) => {
    if (last) gaps.push(time - last);
    last = time;
    if (!stop) requestAnimationFrame(tick);
  };
  const started = performance.now();
  requestAnimationFrame(tick);
  let seen = null;
  const vt = document.startViewTransition(() => {
    seen = namesOn(from);
    untag(from);
    from.hidden = true;
    to.hidden = false;
    tag(to, scene.id);
  });
  await vt.ready;
  const snapshotMs = performance.now() - started;
  const anims = [...document.getAnimations()].map((anim) => {
    const timing = anim.effect && anim.effect.getComputedTiming();
    return { dur: timing ? timing.duration : null, name: anim.animationName };
  });
  const enter = getComputedStyle(document.documentElement).getPropertyValue("--transition-duration-enter").trim();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  await vt.finished;
  stop = true;
  delete document.documentElement.dataset.morph;
  delete document.documentElement.dataset.morphKind;
  return { gaps, wallMs: performance.now() - started, snapshotMs, seen, landed: namesOn(to), anims, enter, reduced };
}
async function playWithFixtureSurroundings(scene, direction) {
  const list = document.getElementById("list");
  const panel = document.getElementById("panel");
  list.hidden = false;
  panel.hidden = false;
  const result = await play(scene, direction);
  list.hidden = true;
  panel.hidden = true;
  return result;
}
function seek(ms) {
  let duration = 0;
  let count = 0;
  for (const anim of document.getAnimations()) {
    const timing = anim.effect && anim.effect.getComputedTiming();
    const dur = timing && typeof timing.duration === "number" ? timing.duration : 0;
    if (dur <= 0) continue;
    count += 1;
    duration = Math.max(duration, dur);
    anim.pause();
    anim.currentTime = Math.max(0, Math.min(ms, dur - 0.5));
  }
  return { count, duration };
}
async function arm(scene, direction) {
  const from = direction === "open" ? source : dest;
  const to = direction === "open" ? dest : source;
  from.hidden = false;
  to.hidden = true;
  untag(from);
  untag(to);
  tag(from, scene.id);
  document.documentElement.dataset.morph = direction;
  document.documentElement.dataset.morphKind = scene.id;
  const vt = document.startViewTransition(() => {
    untag(from);
    from.hidden = true;
    to.hidden = false;
    tag(to, scene.id);
  });
  window.__vt = vt;
  await vt.ready;
  return seek(0);
}
window.__morph = { prepare, play, playWithFixtureSurroundings, arm, seek };
</script>
</body>
</html>`;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function longest(anims: Array<{ dur: number | string | null }>): number {
  const values = anims.map((anim) => (typeof anim.dur === "number" ? anim.dur : 0));
  return values.length ? Math.max(...values) : 0;
}

function summarize(gaps: number[]) {
  const sorted = [...gaps].sort((a, b) => a - b);
  const mean = gaps.length ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : 0;
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const max = sorted.at(-1) ?? 0;
  const dropped = gaps.reduce((sum, gap) => sum + Math.max(0, Math.round(gap / BUDGET_MS) - 1), 0);
  return {
    frames: gaps.length,
    meanMs: round(mean),
    medianMs: round(median),
    maxMs: round(max),
    dropped,
    over16_7: gaps.filter((gap) => gap > BUDGET_MS + 0.2).length,
  };
}

async function shot(page: Page, theme: string, id: string, phase: string) {
  const dir = join(OUT, theme);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${id}-${phase}.png`) });
}

async function main() {
  const css = readFileSync(join(ROOT, "src/styles.css"), "utf8");
  const enter = token(css, "--transition-duration-enter");
  const ui = token(css, "--transition-duration-ui");
  const micro = token(css, "--transition-duration-micro");
  const emphasized = token(css, "--ease-emphasized");
  const exit = token(css, "--ease-exit");
  const rootVars = [
    `--transition-duration-enter: ${enter}`,
    `--transition-duration-ui: ${ui}`,
    `--transition-duration-micro: ${micro}`,
    `--ease-emphasized: ${emphasized}`,
    `--ease-exit: ${exit}`,
    "--radius-xl: 12px",
  ].join("; ") + ";";
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars"] });
  const report: Record<string, unknown> = {
    scope: "fixture-only",
    hardwareMeasured: false,
    budgetMs: BUDGET_MS,
    tokens: { enter, ui, micro, emphasized, exit },
    places: {} as Record<string, unknown>,
    fixtureWithSurroundings: {} as Record<string, unknown>,
  };
  try {
    const page = await browser.newPage({
      viewport: { width: 960, height: 640 },
      deviceScaleFactor: 1,
      reducedMotion: "no-preference",
    });
    const client = await page.context().newCDPSession(page);
    await client.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
    });
    await page.setContent(pageHtml(morphBlock(css), rootVars), { waitUntil: "load" });
    const supported = await page.evaluate(() => typeof document.startViewTransition === "function");
    if (!supported) throw new Error("headless Chrome has no view transitions");
    const warm = SCENES[0];
    await page.evaluate((scene) => window.__morph.prepare(scene, "light"), warm);
    await page.evaluate((scene) => window.__morph.play(scene, "open"), warm);
    await page.evaluate((scene) => window.__morph.play(scene, "close"), warm);
    const places = report.places as Record<string, unknown>;
    for (const theme of ["light", "dark"] as const) {
      for (const scene of SCENES) {
        await page.evaluate(({ scene, theme }) => window.__morph.prepare(scene, theme), { scene, theme });
        const open = await page.evaluate((scene) => window.__morph.play(scene, "open"), scene);
        const close = await page.evaluate((scene) => window.__morph.play(scene, "close"), scene);
        const surroundingsOpen = await page.evaluate((scene) => window.__morph.playWithFixtureSurroundings(scene, "open"), scene);
        await page.evaluate(({ scene, theme }) => window.__morph.prepare(scene, theme), { scene, theme });
        const armed = await page.evaluate((scene) => window.__morph.arm(scene, "open"), scene);
        const duration = armed.duration;
        // The arrival curve spends most of the move in the first part of the duration.
        const paint = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await page.evaluate(() => window.__morph.seek(8));
        await paint();
        await shot(page, theme, scene.id, "start");
        await page.evaluate((ms) => window.__morph.seek(ms), duration * 0.14);
        await paint();
        await shot(page, theme, scene.id, "mid");
        await page.evaluate((ms) => window.__morph.seek(ms), Math.max(0, duration - 8));
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await shot(page, theme, scene.id, "end");
        await page.evaluate(() => { window.__vt?.skipTransition(); delete document.documentElement.dataset.morph; });
        const key = `${theme}/${scene.id}`;
        places[key] = {
          scope: "fixture-only",
          open: { ...summarize(open.gaps), wallMs: round(open.wallMs), snapshotMs: round(open.snapshotMs), animMs: round(longest(open.anims)), seen: open.seen, reduced: open.reduced },
          close: { ...summarize(close.gaps), wallMs: round(close.wallMs), snapshotMs: round(close.snapshotMs), animMs: round(longest(close.anims)) },
          captureAnimations: armed.count,
          captureDurationMs: round(duration),
        };
        (report.fixtureWithSurroundings as Record<string, unknown>)[key] = {
          scope: "fixture-with-surroundings",
          open: { ...summarize(surroundingsOpen.gaps), wallMs: round(surroundingsOpen.wallMs), snapshotMs: round(surroundingsOpen.snapshotMs), animMs: round(longest(surroundingsOpen.anims)) },
        };
        console.table([{ scope: "fixture-only", scene: key, ...(places[key] as object) }]);
      }
    }
    const rows = Object.values(places) as Array<{ open: { medianMs: number; maxMs: number }; close: { medianMs: number } }>;
    const medians = rows.flatMap((row) => [row.open.medianMs, row.close.medianMs]).filter((value) => value > 0);
    const median = medians.sort((a, b) => a - b)[Math.floor(medians.length / 2)] ?? 0;
    report.fixtureFrameMedianMs = round(median);
    await page.close();
    if (process.argv.includes("--app")) {
      try {
        report.app = await traceAppMorphs(browser, ROOT, OUT, summarize);
      } catch (error) {
        report.appError = String(error);
        process.exitCode = 1;
      }
    }
  } finally {
    await browser.close();
  }
  mkdirSync(dirname(join(OUT, "frames.json")), { recursive: true });
  writeFileSync(join(OUT, "frames.json"), `${JSON.stringify(report, null, 2)}\n`);
  const places = report.places as Record<string, { open: { maxMs: number; frames: number; dropped: number; over16_7: number; animMs: number }; close: { maxMs: number; frames: number; dropped: number; over16_7: number; animMs: number }; captureAnimations: number }>;
  const problems: string[] = [];
  // Record windows are 200 ms open and 120 ms close (D-20261210-044).
  // Page, library, pinned and bot scenes stay on enter (320) and ui (200).
  const floors = (key: string) => key.endsWith("/record") ? { open: 180, close: 100 } : { open: 300, close: 180 };
  for (const [key, row] of Object.entries(places)) {
    const floor = floors(key);
    if (row.open.frames < 8) problems.push(`${key} open recorded ${row.open.frames} frames`);
    if (row.close.frames < 4) problems.push(`${key} close recorded ${row.close.frames} frames`);
    if (row.open.animMs < floor.open) problems.push(`${key} open animation ${row.open.animMs} ms`);
    if (row.close.animMs < floor.close) problems.push(`${key} close animation ${row.close.animMs} ms`);
    if (row.open.dropped > 0 || row.open.over16_7 > 0) problems.push(`${key} open max ${row.open.maxMs} ms`);
    if (row.close.dropped > 0 || row.close.over16_7 > 0) problems.push(`${key} close max ${row.close.maxMs} ms`);
    if (row.captureAnimations < 1) problems.push(`${key} capture found no animation`);
  }
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}

declare global {
  interface Window {
    __morph: {
      prepare: (scene: (typeof SCENES)[number], theme: string) => void;
      play: (scene: (typeof SCENES)[number], direction: "open" | "close") => Promise<{ gaps: number[]; wallMs: number; snapshotMs: number; seen: { surface: string; title: string; image: string }; landed: { surface: string; title: string; image: string }; anims: Array<{ dur: number | string | null }>; reduced: boolean }>;
      playWithFixtureSurroundings: (scene: (typeof SCENES)[number], direction: "open" | "close") => Promise<{ gaps: number[]; wallMs: number; snapshotMs: number; anims: Array<{ dur: number | string | null }> }>;
      arm: (scene: (typeof SCENES)[number], direction: "open" | "close") => Promise<{ count: number; duration: number }>;
      seek: (ms: number) => { count: number; duration: number };
    };
    __vt?: { skipTransition: () => void };
  }
}

await main();
