#!/usr/bin/env node
/**
 * Headless screenshots of a page's own desktop window (M-20261207-027): the
 * page's header keeping clear of the system's window buttons, the Windows
 * caption buttons the page draws, and the window's drag region in each state
 * of the window (the page, its header hidden, the app loading, the app
 * deleted, the first frame). Gallery src/gallery/page-window.html in headless
 * Chromium only: no window is shown, nothing is clicked on the screen.
 *
 * The macOS traffic lights are drawn by macOS, not by the page: a dashed
 * outline marks where they sit (electron/window-chrome.mjs, x 16, y 16).
 * With --regions (every shot named *-regions) the drag region is painted the
 * way Electron resolves it: in document order, each -webkit-app-region: drag
 * box is added and each no-drag box is cut out.
 *
 * Each shot also probes points of the window (the free top, each control,
 * the caption buttons) against that same region and prints the answers.
 *
 * --before: only the page with its header shown, no platform bridge (the
 * window as 0.8.191 drew it: no system buttons from the page, X at the edge),
 * files prefixed before-; run it on a tree with the previous PageViewer.tsx.
 *
 * Usage: node scripts/capture/page-window-controls.mjs [--out DIR] [--port N] [--before]
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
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
const before = process.argv.includes("--before");

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

/** Paint the drag region as Electron resolves it, over the page. */
function paintRegions() {
  const width = innerWidth;
  const height = innerHeight;
  const canvas = document.createElement("canvas");
  canvas.width = width * devicePixelRatio;
  canvas.height = height * devicePixelRatio;
  Object.assign(canvas.style, { position: "fixed", left: "0", top: "0", width: `${width}px`, height: `${height}px`, pointerEvents: "none", zIndex: "2147483646" });
  const context = canvas.getContext("2d");
  context.scale(devicePixelRatio, devicePixelRatio);
  context.fillStyle = "rgba(34, 197, 94, 0.42)";
  let drag = 0;
  for (const element of document.querySelectorAll("body *")) {
    const style = getComputedStyle(element);
    const mode = style.getPropertyValue("-webkit-app-region") || style.getPropertyValue("app-region");
    if (mode !== "drag" && mode !== "no-drag") continue;
    const box = element.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    if (mode === "drag") {
      drag += 1;
      context.fillRect(box.left, box.top, box.width, box.height);
    } else {
      context.clearRect(box.left, box.top, box.width, box.height);
    }
  }
  document.body.append(canvas);
  return drag;
}

/** The drag region at a few points, resolved as Electron does it. */
function probe() {
  const regions = [];
  for (const element of document.querySelectorAll("body *")) {
    const style = getComputedStyle(element);
    const mode = style.getPropertyValue("-webkit-app-region") || style.getPropertyValue("app-region");
    if (mode !== "drag" && mode !== "no-drag") continue;
    const box = element.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) regions.push({ drag: mode === "drag", box });
  }
  const dragAt = (x, y) => regions.reduce((now, { drag, box }) => (x >= box.left && x < box.right && y >= box.top && y < box.bottom ? drag : now), false);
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
    "page content": { x: innerWidth / 2, y: innerHeight - 40 },
  };
  return Object.fromEntries(Object.entries(points).filter(([, point]) => point).map(([name, point]) => [name, dragAt(point.x, point.y) ? "drag" : "click"]));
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
function legend(mac) {
  const key = document.createElement("div");
  key.textContent = mac ? "Green: drags the window. Dashed: macOS draws its buttons here." : "Green: drags the window.";
  Object.assign(key.style, { position: "fixed", left: "12px", bottom: "12px", zIndex: "2147483647", font: "12px system-ui", padding: "4px 8px", borderRadius: "6px", background: "rgba(0,0,0,.72)", color: "#fff", pointerEvents: "none" });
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

  const shots = [];
  for (const [theme, skin] of [["dark", "pulsatrix"], ["light", "daylight"]]) {
    if (before) {
      shots.push({ theme, skin, platform: "", state: "page", hover: true, regions: true });
      continue;
    }
    for (const platform of ["darwin", "win32"]) {
      shots.push({ theme, skin, platform, state: "page", hover: true, regions: false });
      shots.push({ theme, skin, platform, state: "page", hover: true, regions: true });
      shots.push({ theme, skin, platform, state: "page", hover: false, regions: true });
      shots.push({ theme, skin, platform, state: "loading", hover: false, regions: true });
      shots.push({ theme, skin, platform, state: "gone", hover: true, regions: true });
      shots.push({ theme, skin, platform, state: "boot", hover: false, regions: true });
    }
  }
  for (const shot of shots) {
    const os = shot.platform === "darwin" ? "mac" : shot.platform === "win32" ? "windows" : "no-bridge";
    const name = `${before ? "before-" : ""}${shot.theme}-${os}-${shot.state}${shot.state === "page" && !shot.hover ? "-idle" : ""}${shot.regions ? "-regions" : ""}.png`;
    await page.goto(`${base}?platform=${shot.platform}&skin=${shot.skin}&lang=en&state=${shot.state}&hover=${shot.hover ? 1 : 0}`, { waitUntil: "load" });
    if (shot.state === "page") await page.waitForSelector("[data-page-viewer-frame]", { timeout: 15_000 });
    if (shot.state === "gone") await page.waitForSelector("[data-page-surface] [role=status], [data-page-surface] h2, [data-page-surface] p", { timeout: 15_000 });
    await page.waitForTimeout(700);
    const facts = await page.evaluate(() => {
      const header = document.querySelector("[data-page-header]");
      const style = header ? getComputedStyle(header) : null;
      const caption = [...document.querySelectorAll("button")].filter((button) => ["Minimize", "Maximize", "Close"].includes(button.getAttribute("aria-label") ?? "")).map((button) => button.getBoundingClientRect());
      const right = [...(header?.querySelectorAll("button") ?? [])].map((button) => button.getBoundingClientRect());
      const close = document.querySelector("[data-page-close]")?.getBoundingClientRect();
      return {
        chrome: header?.closest("[data-page-surface]")?.getAttribute("data-page-chrome") ?? null,
        paddingLeft: style?.paddingLeft ?? null,
        paddingRight: style?.paddingRight ?? null,
        closeLeft: close ? Math.round(close.left) : null,
        captionButtons: caption.length,
        // the bar's rightmost control against the caption buttons' left edge
        barRight: right.length ? Math.round(Math.max(...right.map((box) => box.right))) : null,
        captionLeft: caption.length ? Math.round(Math.min(...caption.map((box) => box.left))) : null,
      };
    });
    const probed = await page.evaluate(probe);
    if (shot.platform === "darwin") await page.evaluate(markTrafficLights);
    const drag = shot.regions ? await page.evaluate(paintRegions) : null;
    if (shot.regions) await page.evaluate(legend, shot.platform === "darwin");
    const path = join(outDir, name);
    await page.screenshot({ path });
    results.push({ name, ...shot, ...facts, dragBoxes: drag, probe: probed });
    console.log(JSON.stringify({ name, ...facts, dragBoxes: drag, probe: probed }));
  }
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  if (log) console.error(log.slice(-4000));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  try { process.kill(-vite.pid, "SIGTERM"); } catch { /* gone */ }
}
