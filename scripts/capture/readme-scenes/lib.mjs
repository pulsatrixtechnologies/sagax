// Shared helpers: the app in headless Chrome on the README fixture, the
// snapshot of a real state, and the SVG writer (prims -> SVG elements).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const OUT = process.env.SAGAX_SCENE_OUTPUT;
export const WT = join(HERE, "../../..");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const VIEW = { width: 1040, height: 660 };

const { chromium } = await import(pathToFileURL(join(WT, "node_modules/playwright/index.mjs")).href);
export { chromium };
export const info = JSON.parse(readFileSync(join(OUT, "fixture.log"), "utf8").match(/\{"appUrl".*\}/)[0]);
import sagaxSnap from "./snap.js";

export const launch = () => chromium.launch({ headless: true, channel: "chrome" });

// the README appearance (scripts/capture/readme-shots.mjs README_SETUP), keys read from the repo's own settings table
const { settingSpec } = await import(pathToFileURL(join(WT, "shared/settings-actions.ts")).href);
const pref = (name) => settingSpec(`appearance.${name}`)?.read?.().preference;
export const PREF = { skin: pref("skin"), mode: pref("mode") };
const README_SETUP = { [pref("botAccent")]: "1", [pref("sidebarDensity")]: "comfortable", [pref("sidebarPeopleApart")]: "on", [pref("showSuggestions")]: "0", [pref("showAllHistory")]: "0", [pref("showPermissions")]: "0", [pref("sidebarLogo")]: "0", [pref("routinesBadge")]: "0", [pref("hdMascots")]: "off" };

export const THEMES = { dark: { suffix: "", skin: "midnight", scheme: "dark" }, light: { suffix: "-light", skin: "daylight", scheme: "light" } };

export async function appContext(browser, themeName, { view = VIEW, extra = {}, setup = true, motion = true } = {}) {
  const theme = THEMES[themeName];
  const context = await browser.newContext({ viewport: view, deviceScaleFactor: 2, colorScheme: theme.scheme, locale: "en-US", timezoneId: "UTC", reducedMotion: motion ? "no-preference" : "reduce" });
  const store = { ...(setup ? README_SETUP : {}), [PREF.skin]: theme.skin, [PREF.mode]: theme.scheme, ...extra };
  await context.addInitScript(({ store }) => { if (!sessionStorage.getItem("rd-init")) { for (const [k, v] of Object.entries(store)) localStorage.setItem(k, v); sessionStorage.setItem("rd-init", "1"); } }, { store });
  return context;
}

export async function openApp(context) {
  const page = await context.newPage();
  await page.goto(info.appUrl, { waitUntil: "load" });
  await page.waitForSelector("[data-sidebar-bot-row], [data-interface-layout]", { timeout: 120_000 });
  await page.addStyleTag({ content: "[data-achievement-toaster]{display:none !important} *{caret-color:transparent !important}" });
  await sleep(1500);
  const terms = page.locator("[data-terms-accept]");
  if (await terms.count()) { await terms.click(); await sleep(800); }
  const ui = {
    openBot: async (key) => { await page.click(`[data-sidebar-bot-row="${info.ids[key].id}"]`); await sleep(1200); },
    toLatest: async () => { const jump = page.getByRole("button", { name: "Jump to latest messages" }); if (await jump.count()) { await jump.first().click().catch(() => {}); await sleep(800); } },
    profileMenu: async (...items) => { await page.getByRole("button", { name: "Alex Morgan" }).click(); for (const item of items) { await sleep(400); await page.getByRole("menuitem", { name: new RegExp("^" + item) }).first().click(); } await sleep(1500); },
    settingsPage: async (row) => { await ui.profileMenu("Settings"); await page.click(`[data-settings-nav-row="${row}"]`); await sleep(1500); },
    openPanel: async () => { await page.click("[data-bot-header-pill]"); await sleep(1500); },
    openGroup: async () => {
      await page.click(`[data-sidebar-group-row="${info.groupId}"]`); await sleep(1500);
      const notice = page.getByText("Group conversations use more");
      if (await notice.count()) { await notice.locator("xpath=..").getByRole("button").first().click().catch(() => {}); await sleep(400); }
      await ui.toLatest();
    },
  };
  return { page, ui };
}

export const writeScene = (scene) => writeFileSync(info.scenePath, JSON.stringify(scene));
export const streamedScene = (reply, waitMs = 2600, tokenMs = 55) => ({ mode: "voice", env: { FAKE_CLAUDE_FIRST_TOKEN_MS: String(waitMs), FAKE_CLAUDE_TOKEN_MS: String(tokenMs), FAKE_CLAUDE_VOICE_REPLY: reply } });

/** One real state: the measured primitives and the real screenshot. */
const bigCache = new Map();
export async function snapState(page, { shot, keepMouse } = {}) {
  await page.evaluate(() => document.fonts.ready);
  if (keepMouse !== "none") await page.mouse.move(...(keepMouse ?? [2, 300]));
  if (!keepMouse) await sleep(250);
  await page.evaluate(() => { window.__rdPaused = document.getAnimations().filter((a) => a.playState === "running"); for (const a of window.__rdPaused) a.pause(); });
  if (shot) { mkdirSync(dirname(shot), { recursive: true }); await page.screenshot({ path: shot }); }
  // the bots' own artwork (the owl, the shapes) is heavy as vectors: each one is photographed alone, on a transparent ground
  const bigs = await page.evaluate(() => {
    const out = []; let i = 0;
    const hash = (s) => { let h = 5381; for (let k = 0; k < s.length; k++) h = ((h << 5) + h + s.charCodeAt(k)) | 0; return (h >>> 0).toString(36); };
    for (const svg of document.querySelectorAll("svg")) {
      svg.removeAttribute("data-rd-big");
      if (svg.innerHTML.length < 2600) continue;
      const b = svg.getBoundingClientRect();
      if (b.width < 4 || b.right < 0 || b.bottom < 0 || b.left > innerWidth || b.top > innerHeight) continue;
      const cs = getComputedStyle(svg); if (cs.visibility === "hidden" || cs.display === "none") continue;
      const id = String(i++); svg.setAttribute("data-rd-big", id);
      const pad = Math.ceil(Math.max(b.width, b.height) * 0.3);
      // one picture per bot and size: who it is comes from the nearest text around it (its row, its pill, its message)
      let host = svg.parentElement, line = "";
      for (let up = 0; host && up < 10; up++, host = host.parentElement) { line = (host.getAttribute("aria-label") || host.innerText || "").trim().split("\n")[0].slice(0, 40); if (line) break; }
      const nth = host ? [...host.querySelectorAll("svg")].filter((x) => x.innerHTML.length >= 2600).indexOf(svg) : 0;
      out.push({ id, key: "b" + hash(line + "#" + nth + cs.color + Math.round(b.width / 2)), x: Math.floor(b.left) - pad, y: Math.floor(b.top) - pad, w: Math.ceil(b.width) + 2 * pad + 1, h: Math.ceil(b.height) + 2 * pad + 1 });
    }
    return out;
  });
  const need = bigs.filter((b) => !bigCache.has(b.key));
  if (need.length) {
    for (const b of need) {
      const style = await page.addStyleTag({ content: `*{transition:none !important} html *{visibility:hidden !important} html,body{background:transparent !important} [data-rd-big="${b.id}"],[data-rd-big="${b.id}"] *{visibility:visible !important}` });
      const png = await page.screenshot({ clip: { x: b.x, y: b.y, width: b.w, height: b.h }, omitBackground: true });
      await style.evaluate((node) => node.remove());
      const url = await page.evaluate(async (b64) => { const im = new Image(); im.src = "data:image/png;base64," + b64; await im.decode(); const c = document.createElement("canvas"); c.width = Math.round(im.naturalWidth * 0.75); c.height = Math.round(im.naturalHeight * 0.75); const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(im, 0, 0, c.width, c.height); return c.toDataURL("image/webp", 0.8); }, png.toString("base64"));
      bigCache.set(b.key, url);
    }
  }
  await page.evaluate((map) => { window.__rdBig = map; }, Object.fromEntries(bigs.map((b) => [b.id, { ...b, url: bigCache.get(b.key) }])));
  const data0 = await page.evaluate(sagaxSnap);
  await page.evaluate(() => { for (const a of window.__rdPaused ?? []) { try { a.play(); } catch {} } });
  return data0;
}

// ---------------------------------------------------------------- SVG writer
const hex2 = (n) => Math.round(n).toString(16).padStart(2, "0");
export const hex = (c, op = 1) => {
  if (!c) return "none";
  const a = c[3] * op;
  let base = `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}`;
  if (a >= 0.999) { if (base[1] === base[2] && base[3] === base[4] && base[5] === base[6]) base = `#${base[1]}${base[3]}${base[5]}`; return base; }
  return base + hex2(a * 255);
};
const n = (v) => String(Math.round(v * 10) / 10);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export class Writer {
  constructor() { this.textClasses = new Map(); this.clips = new Map(); this.grads = new Map(); this.filters = new Map(); this.symbols = {}; this.images = {}; this.usedSymbols = new Set(); this.usedImages = new Set(); this.fonts = new Set(); this.chars = { sans: new Set(), mono: new Set(), serif: new Set() }; }
  addData(data) { Object.assign(this.symbols, data.symbols); Object.assign(this.images, data.images); }
  textClass(p) {
    const key = [p.fs, p.fw, p.fam, hex(p.fill, p.op), p.it, p.ls, p.deco].join("|");
    if (!this.textClasses.has(key)) this.textClasses.set(key, { name: "t" + this.textClasses.size.toString(36), p });
    return this.textClasses.get(key).name;
  }
  clipId(c) {
    const key = [c.x, c.y, c.w, c.h, c.r].join(",");
    if (!this.clips.has(key)) this.clips.set(key, { id: "c" + this.clips.size.toString(36), c });
    return this.clips.get(key).id;
  }
  gradId(g) {
    const key = JSON.stringify(g);
    if (!this.grads.has(key)) this.grads.set(key, { id: "g" + this.grads.size.toString(36), g });
    return this.grads.get(key).id;
  }
  blurId(blur) {
    const key = n(blur / 2);
    if (!this.filters.has(key)) this.filters.set(key, { id: "f" + this.filters.size.toString(36), sd: blur / 2 });
    return this.filters.get(key).id;
  }
  shape(p, extra) {
    const r = p.rad ?? [0, 0, 0, 0];
    const uniform = r.every((v) => v === r[0]);
    if (uniform) return `<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}"${r[0] ? ` rx="${n(Math.min(r[0], p.w / 2, p.h / 2))}"` : ""}${extra}/>`;
    const [tl, tr, br, bl] = r; const { x, y, w, h } = p;
    return `<path d="M${n(x + tl)} ${n(y)}H${n(x + w - tr)}${tr ? `A${n(tr)} ${n(tr)} 0 0 1 ${n(x + w)} ${n(y + tr)}` : ""}V${n(y + h - br)}${br ? `A${n(br)} ${n(br)} 0 0 1 ${n(x + w - br)} ${n(y + h)}` : ""}H${n(x + bl)}${bl ? `A${n(bl)} ${n(bl)} 0 0 1 ${n(x)} ${n(y + h - bl)}` : ""}V${n(y + tl)}${tl ? `A${n(tl)} ${n(tl)} 0 0 1 ${n(x + tl)} ${n(y)}` : ""}Z"${extra}/>`;
  }
  /** One primitive -> one SVG element string (the diff key of the scene builder). */
  el(p) {
    const clip = p.clip ? ` clip-path="url(#${this.clipId(p.clip)})"` : "";
    switch (p.t) {
      case "rect": {
        let extra = "";
        if (p.grad) extra += ` fill="url(#${this.gradId(p.grad)})"${p.op < 1 ? ` opacity="${n(p.op * 100) / 100}"` : ""}`;
        else if (p.fill) extra += ` fill="${hex(p.fill, p.op)}"`;
        else extra += ` fill="none"`;
        if (p.stroke) extra += ` stroke="${hex(p.stroke, p.op)}"${p.sw !== 1 ? ` stroke-width="${n(p.sw)}"` : ""}${p.dash ? ` stroke-dasharray="3 3"` : ""}`;
        return this.shape(p, extra + clip);
      }
      case "shadow": {
        // the shadow only outside its box, like the browser paints it
        const pad = p.blur * 2 + 4;
        const outer = `M${n(p.x - pad)} ${n(p.y - pad)}h${n(p.w + 2 * pad)}v${n(p.h + 2 * pad)}h${n(-(p.w + 2 * pad))}z`;
        const hole = { x: p.bx, y: p.by, w: p.bw, h: p.bh, r: p.brad?.[0] ?? 0 };
        const key = "h" + [hole.x, hole.y, hole.w, hole.h, hole.r, pad].map(n).join(",");
        if (!this.clips.has(key)) this.clips.set(key, { id: "c" + this.clips.size.toString(36), hole: { outer, box: hole } });
        return this.shape(p, ` fill="${hex(p.fill, p.op)}" filter="url(#${this.blurId(p.blur)})" clip-path="url(#${this.clips.get(key).id})"`);
      }
      case "text": {
        const cls = this.textClass(p);
        for (const ch of p.str) this.chars[p.fam]?.add(ch);
        return `<text class="${cls}" x="${n(p.x)}" y="${n(p.base)}" textLength="${n(p.w)}"${clip}>${esc(p.str)}</text>`;
      }
      case "icon": {
        this.usedSymbols.add(p.key);
        const rot = p.rot ? ` transform="rotate(${p.rot} ${n(p.x + p.w / 2)} ${n(p.y + p.h / 2)})"` : "";
        const use = `<use href="#${p.key}" x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}"${p.op < 1 ? ` opacity="${n(p.op * 100) / 100}"` : ""}${rot}/>`;
        return clip ? `<g${clip}>${use}</g>` : use;
      }
      case "img": {
        this.usedImages.add(p.key);
        let c = clip;
        if (!c && p.rad) c = ` clip-path="url(#${this.clipId({ x: p.x, y: p.y, w: p.w, h: p.h, r: p.rad })})"`;
        const use = `<use href="#${p.key}" x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}"${p.op < 1 ? ` opacity="${n(p.op * 100) / 100}"` : ""}/>`;
        return c ? `<g${c}>${use}</g>` : use;
      }
    }
    return "";
  }
  defs() {
    let out = "";
    for (const { id, c, hole } of this.clips.values()) {
      if (hole) out += `<clipPath id="${id}"><path clip-rule="evenodd" d="${hole.outer}M${n(hole.box.x + hole.box.r)} ${n(hole.box.y)}h${n(hole.box.w - 2 * hole.box.r)}a${n(hole.box.r)} ${n(hole.box.r)} 0 0 1 ${n(hole.box.r)} ${n(hole.box.r)}v${n(hole.box.h - 2 * hole.box.r)}a${n(hole.box.r)} ${n(hole.box.r)} 0 0 1 ${n(-hole.box.r)} ${n(hole.box.r)}h${n(-(hole.box.w - 2 * hole.box.r))}a${n(hole.box.r)} ${n(hole.box.r)} 0 0 1 ${n(-hole.box.r)} ${n(-hole.box.r)}v${n(-(hole.box.h - 2 * hole.box.r))}a${n(hole.box.r)} ${n(hole.box.r)} 0 0 1 ${n(hole.box.r)} ${n(-hole.box.r)}z"/></clipPath>`;
      else out += `<clipPath id="${id}"><rect x="${n(c.x)}" y="${n(c.y)}" width="${n(c.w)}" height="${n(c.h)}"${c.r ? ` rx="${n(c.r)}"` : ""}/></clipPath>`;
    }
    for (const { id, g } of this.grads.values()) {
      const stops = g.stops.map((s) => `<stop offset="${n(s.o * 100) / 100}" stop-color="${hex([s.c[0], s.c[1], s.c[2], 1])}"${s.c[3] < 1 ? ` stop-opacity="${n(s.c[3] * 100) / 100}"` : ""}/>`).join("");
      if (g.kind === "radial") out += `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${g.cx}" cy="${g.cy}" r="${g.r}">${stops}</radialGradient>`;
      else out += `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${g.x1}" y1="${g.y1}" x2="${g.x2}" y2="${g.y2}">${stops}</linearGradient>`;
    }
    for (const { id, sd } of this.filters.values()) out += `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${n(sd)}"/></filter>`;
    for (const key of this.usedSymbols) { const s = this.symbols[key]; out += `<symbol id="${key}" viewBox="${s.vb}"${s.par ? ` preserveAspectRatio="${s.par}"` : ""}>${s.inner}</symbol>`; }
    for (const key of this.usedImages) {
      const im = this.images[key];
      if (im.svgText) {
        const vb = im.svgText.match(/viewBox="([^"]+)"/)?.[1] ?? "0 0 100 100";
        let inner = im.svgText.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/>\s+</g, "><");
        const ids = [...inner.matchAll(/\sid="([^"]+)"/g)].map((mm) => mm[1]);
        for (const id of ids) { const e = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); inner = inner.replace(new RegExp(`id="${e}"`, "g"), `id="${key}${id}"`).replace(new RegExp(`url\\(#${e}\\)`, "g"), `url(#${key}${id})`).replace(new RegExp(`href="#${e}"`, "g"), `href="#${key}${id}"`); }
        out += `<symbol id="${key}" viewBox="${vb}">${inner}</symbol>`;
      } else out += `<symbol id="${key}" viewBox="0 0 1 1" preserveAspectRatio="none"><image width="1" height="1" preserveAspectRatio="none" href="${im.url}"/></symbol>`;
    }
    return out;
  }
  css(fontCss = "") {
    let out = fontCss;
    out += `text{white-space:pre;font-family:G,"Geist Variable",Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}`;
    for (const { name, p } of this.textClasses.values()) {
      let rule = `font-size:${n(p.fs)}px;fill:${hex(p.fill, p.op)}`;
      if (p.fw !== 400) rule += `;font-weight:${p.fw}`;
      if (p.fam === "mono") rule += `;font-family:GM,"Geist Mono Variable",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace`;
      if (p.fam === "serif") rule += `;font-family:GS,ui-serif,Georgia,"Times New Roman",serif`;
      if (p.it) rule += `;font-style:italic`;
      if (p.ls) rule += `;letter-spacing:${n(p.ls * 100) / 100}px`;
      if (p.deco === "u") rule += `;text-decoration:underline`;
      if (p.deco === "s") rule += `;text-decoration:line-through`;
      out += `.${name}{${rule}}`;
    }
    return out;
  }
}

/** A single real state as a still SVG (used for the proof pairs and for tuning the writer). */
export function stillSvg(data, { fontCss = "" } = {}) {
  const w = new Writer(); w.addData(data);
  const body = data.prims.map((p) => w.el(p)).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${data.W} ${data.H}" width="${data.W}" height="${data.H}"><style>${w.css(fontCss)}</style><defs>${w.defs()}</defs><rect width="${data.W}" height="${data.H}" fill="${hex(data.bg)}"/>${body}</svg>`;
}

/** Render an SVG file through <img> in headless Chrome and screenshot it (what GitHub does). */
export async function shootSvg(browser, svgPath, pngPath, { width, height, scheme = "dark", atMs = 0, reduced = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: scheme, reducedMotion: reduced ? "reduce" : "no-preference" });
  const page = await context.newPage();
  const html = svgPath + ".view.html";
  writeFileSync(html, `<body style="margin:0;background:#888"><img id="i" src="${pathToFileURL(svgPath).href}" width="${width}" height="${height}" style="display:block">`);
  await page.goto(pathToFileURL(html).href);
  await page.waitForFunction(() => document.getElementById("i").complete);
  if (atMs) await sleep(atMs);
  await page.screenshot({ path: pngPath });
  await context.close();
}

/** Real capture and SVG render side by side (real on the left), plus how far apart they are. */
export async function compare(browser, realPng, svgPng, outPng, { label = "" } = {}) {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await context.newPage();
  const b64 = (p) => "data:image/png;base64," + readFileSync(p).toString("base64");
  const res = await page.evaluate(async ({ a, b, label }) => {
    const load = async (u) => { const im = new Image(); im.src = u; await im.decode(); return im; };
    const A = await load(a), B = await load(b);
    const w = A.naturalWidth, h = A.naturalHeight;
    const ca = new OffscreenCanvas(w, h), cb = new OffscreenCanvas(w, h);
    const ga = ca.getContext("2d"), gb = cb.getContext("2d");
    ga.drawImage(A, 0, 0); gb.drawImage(B, 0, 0, w, h);
    const da = ga.getImageData(0, 0, w, h).data, db = gb.getImageData(0, 0, w, h).data;
    let sum = 0, far = 0;
    const diff = new ImageData(w, h);
    for (let i = 0; i < da.length; i += 4) {
      const d = (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])) / 3;
      sum += d; if (d > 40) far++;
      const v = Math.min(255, d * 4); diff.data[i] = v; diff.data[i + 1] = d > 40 ? 0 : v; diff.data[i + 2] = d > 40 ? 0 : v; diff.data[i + 3] = 255;
    }
    const gap = 24, head = 56;
    const out = new OffscreenCanvas(w * 2 + gap, h + head);
    const g = out.getContext("2d");
    g.fillStyle = "#6b6b6b"; g.fillRect(0, 0, out.width, out.height);
    g.fillStyle = "#fff"; g.font = "600 28px -apple-system, Helvetica, Arial"; g.textBaseline = "middle";
    g.fillText("L'app réelle" + (label ? " · " + label : ""), 16, head / 2); g.fillText("La scène SVG", w + gap + 16, head / 2);
    g.drawImage(A, 0, head); g.drawImage(B, w + gap, head, w, h);
    const blob = await out.convertToBlob({ type: "image/png" });
    const buf = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const dc = new OffscreenCanvas(w, h); dc.getContext("2d").putImageData(diff, 0, 0);
    const dblob = await dc.convertToBlob({ type: "image/png" }); const dbuf = new Uint8Array(await dblob.arrayBuffer()); let ds = ""; for (let i = 0; i < dbuf.length; i += 0x8000) ds += String.fromCharCode(...dbuf.subarray(i, i + 0x8000));
    return { png: btoa(s), diff: btoa(ds), mean: sum / (da.length / 4), farPct: (far / (da.length / 4)) * 100 };
  }, { a: b64(realPng), b: b64(svgPng), label });
  writeFileSync(outPng, Buffer.from(res.png, "base64"));
  writeFileSync(outPng.replace(/\.png$/, ".diff.png"), Buffer.from(res.diff, "base64"));
  await context.close();
  return { mean: Math.round(res.mean * 100) / 100, farPct: Math.round(res.farPct * 100) / 100 };
}
