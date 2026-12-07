#!/usr/bin/env node
/**
 * Headless screenshots of a page's own desktop window (M-20261207-027): the
 * page's bar keeping clear of the system's window buttons, the Windows
 * caption buttons the page draws, and the window's drag region in each state
 * of the window (the page, its bar's controls hidden, the app loading, the
 * app deleted, the first frame, the error screen). Gallery
 * src/gallery/page-window.html in headless Chromium only: no window is
 * shown, nothing is clicked on the screen.
 *
 * The app in the window is a synthetic one with a header of its own: a
 * button at its top left and one at its top right (served here, in place of
 * the gallery's page). Each shot probes those two buttons the way Electron
 * would take a click there: the drag region at that point, and whether
 * anything of the window is over the app there. A button a click reaches
 * is clicked (it shows a check) and ringed amber; a button under the drag
 * region or under the bar is ringed red, dashed, and left alone.
 *
 * The macOS traffic lights are drawn by macOS, not by the page: a dashed
 * outline marks where they sit (electron/window-chrome.mjs, x 16, y 16).
 * With regions (every shot named *-regions) the drag region is painted the
 * way Electron resolves it: in document order, each -webkit-app-region: drag
 * box is added and each no-drag box is cut out.
 *
 * Each shot also probes points of the window (the free top, each control,
 * the caption buttons) against that same region, measures the bar and the
 * app's frame, and scrolls the app to its end; everything goes to stdout and
 * run.jsonl.
 *
 * --set after (default): this tree, every state, macOS and Windows.
 * --set refused: the page with its bar shown, macOS, files prefixed
 *   refused-; run it on the tree of the head the review refused.
 * --set before: the page with its bar shown, no platform bridge (the window
 *   as 0.8.191 drew it: no system buttons from the page, × at the edge),
 *   files prefixed before-; run it on a tree with origin/main's page.
 *
 * Usage: node scripts/capture/page-window-controls.mjs [--out DIR] [--port N] [--set after|refused|before]
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? process.env.SAGAX_CAPTURE_OUT ?? join(tmpdir(), "sagax-captures", "page-window-controls"));
const underRoot = relative(root, outDir);
if (underRoot && !underRoot.startsWith(`..${sep}`) && underRoot !== ".." && underRoot.split(sep)[0].startsWith("captures")) {
  throw new Error(`captures go outside the repository's captures* folders: ${outDir}`);
}
const port = Number(arg("--port") ?? 5197);
const set = arg("--set") ?? (process.argv.includes("--before") ? "before" : "after");
if (!["after", "refused", "before"].includes(set)) throw new Error(`--set is after, refused or before: ${set}`);

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

/** A synthetic app with a header of its own, a button at each end of it.
 * In the app's style (`own`) it keeps its own colours whatever the theme. */
function appDocument({ dark, own }) {
  const ink = own ? "#10302f" : dark ? "#e8edf5" : "#111827";
  const ground = own ? "#f4fbfa" : dark ? "#0f1520" : "#ffffff";
  const bar = own ? "#0f766e" : dark ? "#1b2a41" : "#e8eef8";
  const barInk = own ? "#ffffff" : dark ? "#ffffff" : "#13233d";
  const button = own ? "#115e59" : dark ? "#27406a" : "#ffffff";
  const edge = own ? "#5eead4" : dark ? "#4b6a9b" : "#9fb3d1";
  const rows = Array.from({ length: 14 }, (_, i) => `<tr><td>T-${1040 + i}</td><td>${["Printer offline", "New laptop setup", "VPN drops at noon", "Shared drive full", "Password reset"][i % 5]}</td><td>${["Open", "Waiting", "Open", "Closed"][i % 4]}</td></tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="${own ? "light" : dark ? "dark" : "light"}">
<style>
html,body{margin:0}
body{font:14px/1.5 system-ui,sans-serif;background:${ground};color:${ink}}
.bar{display:flex;align-items:center;gap:12px;height:52px;box-sizing:border-box;padding:0 12px;background:${bar};color:${barInk}}
.bar h1{flex:1;margin:0;font-size:15px;font-weight:600}
button{font:inherit;height:32px;padding:0 12px;border-radius:8px;border:1px solid ${edge};background:${button};color:${barInk};cursor:pointer}
main{padding:12px 20px}
table{border-collapse:collapse;width:100%}
td{padding:6px 8px;border-bottom:1px solid ${edge}55}
#end{margin:16px 0 4px;font-weight:600}
</style></head><body>
<header class="bar"><button id="app-menu" type="button">&#9776; Menu</button><h1>Synthetic helpdesk board</h1><button id="app-new" type="button">+ New ticket</button></header>
<main><table>${rows}</table><p id="end">End of the synthetic board.</p></main>
<script>window.__clicks=[];for(const b of document.querySelectorAll("button"))b.addEventListener("click",()=>{b.classList.add("clicked");b.textContent+=" \\u2713";window.__clicks.push(b.id)});</script>
</body></html>`;
}

/** Every box with a -webkit-app-region, as Chromium computes it. */
function regionBoxes() {
  const boxes = [];
  for (const element of document.querySelectorAll("body *")) {
    const style = getComputedStyle(element);
    const mode = style.getPropertyValue("-webkit-app-region") || style.getPropertyValue("app-region");
    if (mode !== "drag" && mode !== "no-drag") continue;
    const box = element.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) boxes.push({ drag: mode === "drag", box: { left: box.left, top: box.top, width: box.width, height: box.height } });
  }
  return boxes;
}

/** Paint the drag region as Electron resolves it, over the page. */
function paintRegions(boxes) {
  const canvas = document.createElement("canvas");
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  Object.assign(canvas.style, { position: "fixed", left: "0", top: "0", width: `${innerWidth}px`, height: `${innerHeight}px`, pointerEvents: "none", zIndex: "2147483646" });
  const context = canvas.getContext("2d");
  context.scale(devicePixelRatio, devicePixelRatio);
  context.fillStyle = "rgba(34, 197, 94, 0.42)";
  for (const { drag, box } of boxes) {
    if (drag) context.fillRect(box.left, box.top, box.width, box.height);
    else context.clearRect(box.left, box.top, box.width, box.height);
  }
  document.body.append(canvas);
  return boxes.filter((entry) => entry.drag).length;
}

/** The drag region at points of the window and at the app's own two
 * buttons, resolved as Electron does it; the bar and the app's frame. */
function probe(boxes) {
  const dragAt = (x, y) => boxes.reduce((now, { drag, box }) => (x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height ? drag : now), false);
  const center = (selector) => {
    const element = document.querySelector(selector);
    if (!element) return null;
    const box = element.getBoundingClientRect();
    return box.width > 0 ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
  };
  const points = {
    "top edge, middle": { x: innerWidth / 2, y: 3 },
    "below the buttons, middle": { x: innerWidth / 2, y: 50 },
    "beside the title pill": (() => {
      const title = document.querySelector("[data-page-title]")?.getBoundingClientRect();
      return title ? { x: title.left - 8, y: title.top + title.height / 2 } : null;
    })(),
    "close (x)": center("[data-page-close]"),
    "title pill": center("[data-page-title]"),
    "download": center("[data-page-download]"),
    "more": center("[data-page-more] button, button[data-page-more]"),
    "full screen": center("[data-page-fullscreen]"),
    "share": center("[data-page-share]"),
    "caption close": center("button[aria-label='Close']:not([data-page-close])"),
    "page close": center("[data-page-unavailable-close]"),
    "reload": center("[role=alert] button"),
    "page content": { x: innerWidth / 2, y: innerHeight - 40 },
  };
  const probed = Object.fromEntries(Object.entries(points).filter(([, point]) => point).map(([name, point]) => [name, dragAt(point.x, point.y) ? "drag" : "click"]));
  const frame = document.querySelector("[data-page-viewer-frame]");
  const header = document.querySelector("[data-page-header]");
  const surface = document.querySelector("[data-page-surface]");
  const app = {};
  if (frame?.contentDocument) {
    const at = frame.getBoundingClientRect();
    for (const id of ["app-menu", "app-new"]) {
      const button = frame.contentDocument.getElementById(id)?.getBoundingClientRect();
      if (!button) continue;
      const x = at.left + button.left + button.width / 2;
      const y = at.top + button.top + button.height / 2;
      const top = document.elementFromPoint(x, y);
      const region = dragAt(x, y) ? "drag" : "click";
      app[id] = {
        x: Math.round(x), y: Math.round(y),
        box: { left: Math.round(at.left + button.left), top: Math.round(at.top + button.top), width: Math.round(button.width), height: Math.round(button.height) },
        region, over: top === frame ? "the app" : `${top?.tagName.toLowerCase()}${top?.getAttribute("aria-label") ? ` (${top.getAttribute("aria-label")})` : ""}`, reaches: region === "click" && top === frame,
      };
    }
  }
  const round = (value) => (value == null ? null : Math.round(value));
  return {
    points: probed,
    app,
    barBottom: round(header?.getBoundingClientRect().bottom),
    frameTop: round(frame?.getBoundingClientRect().top),
    frameBottom: round(frame?.getBoundingClientRect().bottom),
    innerHeight,
    barBackground: header ? getComputedStyle(header).backgroundColor : null,
    pageBackground: surface ? getComputedStyle(surface).backgroundColor : null,
  };
}

/** Scroll the app to its end and back: its last line shows in the frame. */
function scrollsToEnd() {
  const frame = document.querySelector("[data-page-viewer-frame]");
  const doc = frame?.contentDocument;
  if (!doc?.scrollingElement) return null;
  const scroller = doc.scrollingElement;
  scroller.scrollTop = scroller.scrollHeight;
  const end = doc.getElementById("end")?.getBoundingClientRect();
  const shown = Boolean(end) && end.bottom <= frame.clientHeight + 0.5 && end.top >= 0;
  scroller.scrollTop = 0;
  return { scrolls: scroller.scrollHeight > scroller.clientHeight, lastLineShown: shown };
}

/** Ring the app's own two buttons: amber where a click reaches them, red
 * where the window's drag region (or the bar) takes it. */
function ringAppButtons(app) {
  for (const result of Object.values(app)) {
    const ring = document.createElement("div");
    const ok = result.reaches;
    const { left, top, width, height } = result.box;
    Object.assign(ring.style, { position: "fixed", left: `${left - 4}px`, top: `${top - 4}px`, width: `${width + 8}px`, height: `${height + 8}px`, border: `2px ${ok ? "solid" : "dashed"} ${ok ? "#f59e0b" : "#ef4444"}`, borderRadius: "11px", zIndex: "2147483647", pointerEvents: "none", boxSizing: "border-box" });
    document.body.append(ring);
  }
}

/** Where macOS draws its traffic lights in this window (not the page's). */
function markTrafficLights() {
  const marks = document.createElement("div");
  Object.assign(marks.style, { position: "fixed", left: "16px", top: "16px", display: "flex", gap: "6px", zIndex: "2147483647", pointerEvents: "none" });
  for (let index = 0; index < 3; index += 1) {
    const light = document.createElement("span");
    Object.assign(light.style, { width: "14px", height: "14px", borderRadius: "50%", border: "1.5px dashed #9ca3af", boxSizing: "border-box" });
    marks.append(light);
  }
  document.body.append(marks);
}

/** A small key at the bottom: what the colours and outlines mean. */
function legend({ mac, app }) {
  const key = document.createElement("div");
  const parts = ["Green: drags the window."];
  if (app) parts.push("App's own buttons: amber = a click reaches them, red dashed = the window's drag region or its bar takes it.");
  if (mac) parts.push("Dashed: macOS draws its buttons here.");
  key.textContent = parts.join(" ");
  Object.assign(key.style, { position: "fixed", left: "12px", right: "12px", bottom: "12px", zIndex: "2147483647", font: "12px system-ui", padding: "4px 8px", borderRadius: "6px", background: "rgba(0,0,0,.72)", color: "#fff", pointerEvents: "none" });
  document.body.append(key);
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

let browser;
const results = [];
try {
  const base = `http://127.0.0.1:${port}/src/gallery/page-window.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({
    headless: true,
    ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : {}),
  });
  // the first size of a page window that fits its page (PAGE_WINDOW_FIT_DEFAULT_WIDTH)
  const page = await browser.newPage({ viewport: { width: 720, height: 420 }, deviceScaleFactor: 2 });
  page.on("pageerror", (error) => console.error("page error:", error.stack));
  // the app in the window: a synthetic one with a header of its own
  await page.route("**/pages/preview/**", (route) => {
    const asked = new URL(route.request().url()).searchParams;
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: appDocument({ dark: asked.get("theme") !== "light", own: asked.get("appearance") === "own" }) });
  });

  const shots = [];
  for (const [theme, skin] of [["dark", "pulsatrix"], ["light", "daylight"]]) {
    if (set === "before" || set === "refused") {
      const platform = set === "before" ? "" : "darwin";
      shots.push({ theme, skin, platform, state: "page", hover: true, regions: false });
      shots.push({ theme, skin, platform, state: "page", hover: true, regions: true });
      continue;
    }
    for (const platform of ["darwin", "win32"]) {
      shots.push({ theme, skin, platform, state: "page", hover: true, regions: false });
      shots.push({ theme, skin, platform, state: "page", hover: true, regions: true });
      shots.push({ theme, skin, platform, state: "page", hover: false, regions: true });
      shots.push({ theme, skin, platform, state: "loading", hover: false, regions: true });
      shots.push({ theme, skin, platform, state: "gone", hover: true, regions: true });
      shots.push({ theme, skin, platform, state: "boot", hover: false, regions: true });
      shots.push({ theme, skin, platform, state: "error", hover: false, regions: true });
    }
    shots.push({ theme, skin, platform: "darwin", state: "page", hover: true, regions: false, own: true });
  }
  for (const shot of shots) {
    const os = shot.platform === "darwin" ? "mac" : shot.platform === "win32" ? "windows" : "no-bridge";
    const name = `${set}-${shot.theme}-${os}-${shot.state}${shot.own ? "-own-style" : ""}${shot.state === "page" && !shot.hover ? "-idle" : ""}${shot.regions ? "-regions" : ""}.png`;
    await page.goto(`${base}?platform=${shot.platform}&skin=${shot.skin}&lang=en&state=${shot.state}&hover=${shot.hover ? 1 : 0}${shot.own ? "&appearance=own" : ""}`, { waitUntil: "load" });
    if (shot.state === "page") {
      await page.waitForSelector("[data-page-viewer-frame]", { timeout: 15_000 });
      await page.waitForFunction(() => Boolean(document.querySelector("[data-page-viewer-frame]")?.contentDocument?.getElementById("app-new")), null, { timeout: 15_000 });
    }
    if (shot.state === "gone") await page.waitForSelector("[data-page-unavailable]", { timeout: 15_000 });
    await page.waitForTimeout(700);
    const boxes = await page.evaluate(regionBoxes);
    const facts = await page.evaluate(probe, boxes);
    const scroll = shot.state === "page" ? await page.evaluate(scrollsToEnd) : null;
    const header = await page.evaluate(() => {
      const element = document.querySelector("[data-page-header]");
      const style = element ? getComputedStyle(element) : null;
      const caption = [...document.querySelectorAll("button")].filter((button) => ["Minimize", "Maximize", "Close"].includes(button.getAttribute("aria-label") ?? "")).map((button) => button.getBoundingClientRect());
      const right = [...(element?.querySelectorAll("button") ?? [])].map((button) => button.getBoundingClientRect());
      return {
        chrome: element?.closest("[data-page-surface]")?.getAttribute("data-page-chrome") ?? null,
        paddingLeft: style?.paddingLeft ?? null,
        paddingRight: style?.paddingRight ?? null,
        captionButtons: caption.length,
        // the bar's rightmost control against the caption buttons' left edge
        barRight: right.length ? Math.round(Math.max(...right.map((box) => box.right))) : null,
        captionLeft: caption.length ? Math.round(Math.min(...caption.map((box) => box.left))) : null,
      };
    });
    // a click on the app's own buttons, only where Electron would let it
    // through, and only with the pointer over the window (a click there
    // focuses the app, which shows the bar, #2336)
    let clicks = 0;
    for (const result of Object.values(facts.app)) {
      if (!result.reaches || !shot.hover) continue;
      await page.mouse.click(result.x, result.y);
      clicks += 1;
    }
    if (clicks) await page.waitForTimeout(150);
    const received = shot.state === "page" ? await page.evaluate(() => document.querySelector("[data-page-viewer-frame]")?.contentWindow?.__clicks ?? []) : [];
    if (shot.platform === "darwin") await page.evaluate(markTrafficLights);
    if (shot.regions) await page.evaluate(paintRegions, boxes);
    if (Object.keys(facts.app).length) await page.evaluate(ringAppButtons, facts.app);
    if (shot.regions) await page.evaluate(legend, { mac: shot.platform === "darwin", app: Object.keys(facts.app).length > 0 });
    await page.screenshot({ path: join(outDir, name) });
    const line = { name, set, ...shot, ...header, ...facts, scroll, clicked: received, dragBoxes: boxes.filter((entry) => entry.drag).length };
    results.push(line);
    console.log(JSON.stringify(line));
  }
  await writeFile(join(outDir, `${set}-run.jsonl`), results.map((line) => JSON.stringify(line)).join("\n") + "\n");
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  if (log) console.error(log.slice(-4000));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid, "SIGTERM"); } catch { /* gone */ }
}
