#!/usr/bin/env node
/**
 * The one mascot size rule (M-20261129-041): every mascot type, in the same
 * box, shows the same silhouette. This measures the silhouette each type
 * really draws, and captures a character and a shape side by side on the two
 * surfaces the owner pointed at: the sidebar's pinned tile and a bot page's
 * hero, light and dark.
 *
 * How a silhouette is measured: the box's region is shot twice, once with the
 * mascot shown and once with it hidden, and the pixels that moved are its
 * drawing. A difference, not an alpha channel, so an opaque sidebar or a
 * banner behind the hero cannot fake ink. The skin's drop shadow under a
 * mascot is turned off for the measures (`--mascot-filter: none`), which is
 * what the dark skin already does: a soft shadow is glow, not the body.
 *
 * - measures: for every type in src/gallery/mascot-sizes.html (the shapes,
 *   every character, an imported picture), at the box sizes the app uses, with
 *   and without the fill rule the sidebar tile and the bot panel use: the
 *   silhouette's width and height as shares of the box, and where its centre
 *   lands from the box's centre. Then the same on a real sidebar tile, a real
 *   row and a real bot page's hero.
 * - shots: the tile, a row and the hero, a shape and a character, light and
 *   dark, under `--prefix` (run it once on the old code with `--prefix before`,
 *   once on the new with `--prefix after`).
 * - `--montage`: no app, no server: the before and after shots already on disk
 *   are put beside each other, one sheet per surface and skin
 *   (`--montage-prefixes before,after`, or `after,after90` for the 90% pair).
 * - `--scale 0.9`: the shots draw every mascot at 90% of what the app lays it
 *   out at, around its silhouette's centre (the owner's « maybe 10% too big »,
 *   a comparison only: no code changes).
 * - `--only ink`: the numbers of `shared/mascot-ink.ts`, each type's
 *   silhouette in its art's own frame, full body and bust.
 * - `--only desktop`: each type's silhouette in the floating window's box.
 *
 * Usage: node scripts/capture/mascot-one-size.mjs [--out DIR] [--port N]
 *          [--prefix before|after] [--skins light,dark]
 *          [--only measures|shots|ink|desktop] [--scale 0.9]
 *          [--montage] [--types shape-circle,owl,shiba]
 * Headless Chrome at a device pixel ratio of 2: no window opens.
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const flag = (name) => process.argv.includes(name);
const outDir = resolve(arg("--out", join(root, "artifacts", "mascot-one-size")));
const port = Number(arg("--port", "5393"));
const prefix = arg("--prefix", "after");
const only = flag("--montage") ? "montage" : arg("--only", "");
const TYPES = arg("--types", "shape-circle,shape-star,shape-cloud,owl,crab,trombi,bunbu,shiba,grump,ogre,frog,picture-circle").split(",").filter(Boolean);
// the boxes the app draws a mascot in: 24 a small row, 42 a sidebar row, 60 the
// pinned tile, 64 the bot panel, 96 the picker's stage, 144 a bot page's hero
const BOX_SIZES = arg("--sizes", "24,42,60,64,96,144").split(",").map(Number);
const SKINS = [{ id: "pulsatrix-light", label: "light" }, { id: "pulsatrix", label: "dark" }].filter((skin) => arg("--skins", "light,dark").split(",").includes(skin.label));
const LOOKS = arg("--looks", "shape-circle,shiba,owl").split(",").filter(Boolean);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const galleryParam = (look, skin) => {
  const q = new URLSearchParams({ skin, lang: "en" });
  if (look === "picture") q.set("picture", "1");
  else if (look.startsWith("shape-")) q.set("shape", look.slice("shape-".length));
  else q.set("character", look);
  return q;
};
const sizesUrl = (fill, skin) => `http://127.0.0.1:${port}/src/gallery/mascot-sizes.html?skin=${skin}&still=1&sizes=${BOX_SIZES.join(",")}&only=${TYPES.join(",")}${fill ? "&fill=1" : ""}`;
const sidebarUrl = (look, skin) => `http://127.0.0.1:${port}/src/gallery/app-shell-sidebar.html?${new URLSearchParams({ shapes: "6", ...Object.fromEntries(galleryParam(look, skin)) })}`;
const botPageUrl = (look, skin) => {
  const q = galleryParam(look, skin);
  if (look === "picture") q.delete("picture");
  return `http://127.0.0.1:${port}/src/gallery/bot-profile.html?${q}`;
};
const TILE = "button:has([data-sidebar-tile-labels])";
// the span whose box is the mascot's box (SidebarMascotAvatar's own box span)
const MASCOT_BOX = "[data-sidebar-mascot] > span";
const TILE_SELECTOR = `${TILE} ${MASCOT_BOX}`;
const ROW_SELECTOR = `[data-sidebar-bot-row] ${MASCOT_BOX}`;
// the bot page's hero: the stage's own box, the mascot centred in it
const HERO_SELECTOR = "[data-bot-profile-hero] [data-mascot-stage]";

async function waitForServer(url, ms = 300_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      /* retry */
    }
    await sleep(500);
  }
  throw new Error(`gallery did not start at ${url}`);
}

/** The shadows under a mascot off, so a measure reads the body, not its glow
 * (the skin's `--mascot-filter`, and the bot page hero's own drop shadow). */
const noShadow = () => {
  document.documentElement.style.setProperty("--mascot-filter", "none");
  const style = document.createElement("style");
  style.textContent = ".profile-mascot-shadow{filter:none!important}";
  document.head.append(style);
};

/** Hide and show what a measure is about, by selector. */
const setHidden = ({ selector, hidden }) => {
  for (const el of document.querySelectorAll(selector)) el.style.visibility = hidden ? "hidden" : "";
};

/**
 * The box a drawing adds to a region: two shots of the region, and the box of
 * the pixels that moved between them, in CSS px, with its centre's offset from
 * the region's centre.
 */
/** The padded box's region, kept inside the viewport (a tile at the window's
 * left edge has no room on its left: what is outside is not shot, and the
 * measure is still taken from the box's own centre). */
const region = (box, viewport) => {
  const pad = Math.round(box.w / 2);
  const x = Math.max(0, Math.round(box.x - pad));
  const y = Math.max(0, Math.round(box.y - pad));
  const right = Math.min(Math.round(viewport.width), Math.round(box.x + box.w + pad));
  const bottom = Math.min(Math.round(viewport.height), Math.round(box.y + box.h + pad));
  return { x, y, width: right - x, height: bottom - y };
};

async function inkOf(page, clip, box, selector) {
  const shown = await page.screenshot({ clip, animations: "disabled" });
  await page.evaluate(setHidden, { selector, hidden: true });
  const blank = await page.screenshot({ clip, animations: "disabled" });
  await page.evaluate(setHidden, { selector, hidden: false });
  const ink = await page.evaluate(
    async ({ a, b, threshold }) => {
      const load = async (base64) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(bitmap, 0, 0);
        return { data: context.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
      };
      const [first, second] = [await load(a), await load(b)];
      const width = Math.min(first.width, second.width);
      const height = Math.min(first.height, second.height);
      let minX = width,
        minY = height,
        maxX = -1,
        maxY = -1;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          const score = Math.abs(first.data[i] - second.data[i]) + Math.abs(first.data[i + 1] - second.data[i + 1]) + Math.abs(first.data[i + 2] - second.data[i + 2]) + Math.abs(first.data[i + 3] - second.data[i + 3]);
          if (score < threshold) continue;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      if (maxX < minX) return null;
      return { pixels: width, w: maxX - minX + 1, h: maxY - minY + 1, cx: (minX + maxX + 1) / 2, cy: (minY + maxY + 1) / 2 };
    },
    { a: shown.toString("base64"), b: blank.toString("base64"), threshold: 40 },
  );
  if (!ink) return null;
  // the shot is `clip` CSS px wide held in `ink.pixels` bitmap pixels
  const css = (n) => (n * clip.width) / ink.pixels;
  // the box's centre inside the shot, in CSS px: the offsets are read from it,
  // never from the shot's centre, which a window edge can move
  const boxCx = box.x + box.w / 2 - clip.x;
  const boxCy = box.y + box.h / 2 - clip.y;
  return {
    inkW: Math.round(css(ink.w) * 100) / 100,
    inkH: Math.round(css(ink.h) * 100) / 100,
    offX: Math.round((css(ink.cx) - boxCx) * 100) / 100,
    offY: Math.round((css(ink.cy) - boxCy) * 100) / 100,
  };
}

/** The same, as shares of the box the mascot was asked to fit. */
const asShares = (ink, boxSize) => ({
  inkShareW: Math.round((ink.inkW / boxSize) * 1000) / 1000,
  inkShareH: Math.round((ink.inkH / boxSize) * 1000) / 1000,
  offX: Math.round((ink.offX / boxSize) * 1000) / 1000,
  offY: Math.round((ink.offY / boxSize) * 1000) / 1000,
  // one number for the silhouette's size: the side of the square of the same area
  size: Math.round(Math.sqrt(ink.inkW * ink.inkH) * 1000) / 1000,
});

const FRAME_BOX = "[data-mascot-frame] > span";

/** Every framed avatar of the sizes gallery, at its own box size. */
async function measureFrames(page) {
  await page.waitForSelector(`${FRAME_BOX} svg, ${FRAME_BOX} img, ${FRAME_BOX} canvas`, { timeout: 180_000 });
  // a lazy picture off screen never loads, so its decode never settles: each
  // is given a moment, and the frame's own wait below sees it once on screen
  await page.evaluate(async () => {
    const settle = (image) => Promise.race([image.decode().catch(() => null), new Promise((done) => setTimeout(done, 2000))]);
    await Promise.all([...document.querySelectorAll("[data-mascot-frame] img")].filter((image) => !image.complete).map(settle));
  });
  await sleep(1800);
  const frames = await page.evaluate(() =>
    [...document.querySelectorAll("[data-mascot-frame]")].map((el, i) => {
      const box = el.firstElementChild.getBoundingClientRect();
      return { i, type: el.getAttribute("data-mascot-type"), size: Number(el.getAttribute("data-mascot-size")), fill: el.getAttribute("data-mascot-fill") === "1", x: box.x, y: box.y, w: box.width, h: box.height };
    }),
  );
  const viewport = page.viewportSize();
  const out = [];
  for (const frame of frames) {
    // one frame at a time, centred in the window: the region around it has room
    const selector = `[data-mascot-type="${frame.type}"][data-mascot-size="${frame.size}"] > span`;
    await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: "center", inline: "center" }), selector);
    // the painted art (the Shiba's HD art, loaded once on screen) drawn, not the vector stand-in it shows while it loads
    await page.waitForFunction((sel) => [...document.querySelectorAll(`${sel} [data-hd]`)].every((el) => el.getAttribute("data-hd") !== "loading"), selector, { timeout: 15_000 }).catch(() => console.error("still loading:", selector));
    await sleep(150);
    const box = await page.evaluate(boxRect, selector);
    if (!box) continue;
    const ink = await inkOf(page, region(box, viewport), box, selector);
    // the box the art itself is laid out at: the fit span, when the one size rule
    // moved it. An ink table reads the drawing against that box, never the box
    // the mascot was asked to fit
    const fit = await page.evaluate(boxRect, `${selector} [data-mascot-fit]`);
    // only this frame's mascot is hidden: the region is inside the frame, so a
    // neighbour's drawing never lands in the pixels looked at
    if (ink) out.push({ type: frame.type, size: frame.size, filled: frame.fill, drawn: Math.round(box.w * 100) / 100, ...asShares(ink, box.w), ...(fit ? { art: asShares(inkOffset(ink, fit, box), fit.w), artDrawn: Math.round(fit.w * 100) / 100 } : {}) });
  }
  return out;
}

/** The ink's offsets re-read from another box: the fit span's centre, not the
 * box's, so the shares are of the drawing's own frame. */
const inkOffset = (ink, ref, box) => ({
  ...ink,
  offX: ink.offX - (ref.x + ref.w / 2 - (box.x + box.w / 2)),
  offY: ink.offY - (ref.y + ref.h / 2 - (box.y + box.h / 2)),
});

/** The box an element is laid out at, in window coordinates. */
const boxRect = (selector) => {
  const el = document.querySelector(selector);
  if (!el) return null;
  const box = el.getBoundingClientRect();
  return { x: box.x, y: box.y, w: box.width, h: box.height };
};

/** One mascot on a real surface: the region is its box, padded by half of it. */
async function measureSurface(page, surface, selector, look) {
  await page.locator(selector).first().scrollIntoViewIfNeeded().catch(() => null);
  await sleep(200);
  const box = await page.evaluate(boxRect, selector);
  if (!box) return null;
  const ink = await inkOf(page, region(box, page.viewportSize()), box, selector);
  if (!ink) return null;
  return { surface, look, box: Math.round(box.w * 100) / 100, ...asShares(ink, box.w) };
}

const waitForSidebar = async (page, look, skin) => {
  await page.goto(sidebarUrl(look, skin), { waitUntil: "load" });
  await page.waitForSelector(TILE_SELECTOR, { timeout: 180_000 });
  // the account menu closed, as it is in the app once a bot is opened
  await page.keyboard.press("Escape");
  await page.evaluate(noShadow);
  await sleep(2500);
};
const waitForBotPage = async (page, look, skin) => {
  await page.goto(botPageUrl(look, skin), { waitUntil: "load" });
  await page.waitForSelector(HERO_SELECTOR, { timeout: 180_000 });
  await page.evaluate(noShadow);
  await sleep(2500);
};

/** The sizes gallery, at every type and box, with or without the tile's fill. */
async function galleryRows(browser, fill) {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1600 }, deviceScaleFactor: 2, colorScheme: "light" });
  context.setDefaultTimeout(180_000);
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error("page error:", error.message));
    await page.goto(sizesUrl(fill, "pulsatrix-light"), { waitUntil: "load" });
    await page.evaluate(noShadow);
    return await measureFrames(page);
  } finally {
    await context.close();
  }
}

/** The numbers `shared/mascot-ink.ts` is built from: each type's silhouette as
 * shares of the frame its own art is laid out at, at a box big enough for the
 * whole body and a box small enough for the bust crop. `art` holds them. */
async function inkTable(browser, report) {
  report.frames.plain = await galleryRows(browser, false);
  const byType = new Map();
  for (const row of report.frames.plain) {
    // the art's own frame: the fit span when the rule moved it, else the box
    // itself (a type the rule leaves alone, or the code before the rule)
    const art = row.art ?? row;
    const drawnPx = row.artDrawn ?? row.drawn;
    const entry = {
      w: art.inkShareW,
      h: art.inkShareH,
      // the centre of the silhouette, as a share of the art's own frame
      cx: Math.round((0.5 + art.offX) * 1000) / 1000,
      cy: Math.round((0.5 + art.offY) * 1000) / 1000,
      drawn: drawnPx,
    };
    const one = byType.get(row.type) ?? {};
    if (drawnPx < 48) {
      // only a crop that is really another drawing is a bust: art that never
      // crops measures the same silhouette at 24 px as at 160
      const full = one.full;
      const cropped = !full || Math.abs(entry.w - full.w) > 0.03 || Math.abs(entry.h - full.h) > 0.03 || Math.abs(entry.cx - full.cx) > 0.02 || Math.abs(entry.cy - full.cy) > 0.02;
      byType.set(row.type, cropped ? { ...one, bust: entry } : one);
    } else {
      byType.set(row.type, { ...one, full: entry });
    }
  }
  report.ink = Object.fromEntries(byType);
  for (const [type, ink] of byType) console.log(type, JSON.stringify(ink));
}

async function measure(browser, report) {
  // every type, at every box size, with and without the tile's fill rule
  for (const fill of [false, true]) {
    report.frames[fill ? "filled" : "plain"] = await galleryRows(browser, fill);
  }
  // the same on the real surfaces
  const sidebar = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, colorScheme: "light" });
  sidebar.setDefaultTimeout(180_000);
  try {
    const page = await sidebar.newPage();
    for (const look of LOOKS) {
      await waitForSidebar(page, look, "pulsatrix-light");
      for (const [surface, selector] of [
        ["sidebar-tile", TILE_SELECTOR],
        ["sidebar-row", ROW_SELECTOR],
      ]) {
        const one = await measureSurface(page, surface, selector, look);
        if (one) report.surfaces.push(one);
        console.log(surface, look, JSON.stringify(one));
      }
    }
  } finally {
    await sidebar.close();
  }
  const botPage = await browser.newContext({ viewport: { width: 1280, height: 1100 }, deviceScaleFactor: 2, colorScheme: "light" });
  botPage.setDefaultTimeout(180_000);
  try {
    const page = await botPage.newPage();
    for (const look of LOOKS) {
      if (look === "picture") continue;
      await waitForBotPage(page, look, "pulsatrix-light");
      const hero = await measureSurface(page, "bot-page-hero", HERO_SELECTOR, look);
      if (hero) report.surfaces.push(hero);
      console.log("hero", look, JSON.stringify(hero));
    }
  } finally {
    await botPage.close();
  }
}

/** The desktop companion (src/gallery/desktop-pet-mascot.html): each type's
 * silhouette in the character's own box (`OWL_SIZE`), as shares of it, the
 * way the floating window draws it. */
async function desktop(browser, report) {
  // the dark skin: the soft shadow a companion throws on the desktop barely
  // moves a dark pixel, so what is measured is the body, not its shadow
  const context = await browser.newContext({ viewport: { width: 1500, height: 1200 }, deviceScaleFactor: 2, colorScheme: "dark" });
  context.setDefaultTimeout(180_000);
  try {
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/src/gallery/desktop-pet-mascot.html?skin=pulsatrix`, { waitUntil: "load" });
    await page.waitForSelector("[data-pair] [data-side=desktop] svg");
    await page.waitForFunction(() => [...document.querySelectorAll("[data-hd]")].every((el) => el.getAttribute("data-hd") !== "loading"));
    await page.evaluate(noShadow);
    // the list's avatar beside each companion moves on its own: hidden, it
    // never lands in the pixels a companion's measure compares
    await page.addStyleTag({ content: "[data-side=list]{visibility:hidden!important}" });
    await sleep(2000);
    const pairs = await page.evaluate(() => [...document.querySelectorAll("[data-pair]")].map((el) => el.getAttribute("data-pair")));
    report.desktop = [];
    for (const pair of pairs) {
      if (pair.startsWith("shape: ") && !["shape: circle", "shape: star", "shape: cloud"].includes(pair)) continue;
      const selector = `[data-pair="${pair}"] [data-side=desktop] > span:first-child`;
      await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: "center", inline: "center" }), selector);
      await sleep(200);
      const box = await page.evaluate(boxRect, selector);
      const ink = await inkOf(page, region(box, page.viewportSize()), box, selector);
      if (!ink) continue;
      const one = { type: pair, box: box.w, ...asShares(ink, box.w) };
      report.desktop.push(one);
      // as `shared/mascot-ink.ts` writes it: shares of the companion's box
      const entry = { w: one.inkShareW, h: one.inkShareH, cx: Math.round((0.5 + one.offX) * 1000) / 1000, cy: Math.round((0.5 + one.offY) * 1000) / 1000 };
      console.log("desktop", pair, JSON.stringify(entry));
    }
  } finally {
    await context.close();
  }
}

/** The 90% comparison (the owner's « maybe 10% too big », a hesitation, so no
 * code changes for it): the capture draws each mascot of the page at `scale`
 * of what the app lays it out at, around the point its silhouette is centred
 * on (50% across, 57.2% down in a box that fills, the middle elsewhere,
 * shared/mascot-ink.ts), which is what the one rule would draw if its
 * reference, the shape, were that much smaller. */
const scaleMascots = ({ selector, scale, fill }) => {
  for (const el of document.querySelectorAll(selector)) {
    // a fit span sits in the avatar's box; elsewhere the element is the box
    const own = el.getBoundingClientRect();
    const box = fill ? el.parentElement.getBoundingClientRect() : own;
    const cx = box.left + box.width * 0.5;
    const cy = box.top + box.height * (fill ? 0.572 : 0.5);
    el.style.transformOrigin = `${cx - own.left}px ${cy - own.top}px`;
    el.style.transform = `scale(${scale})`;
  }
};
const SHOT_SCALE = Number(arg("--scale", "1"));

async function shots(browser) {
  const shotLooks = arg("--shot-types", "shape-circle,shiba").split(",").filter(Boolean);
  const name = (part, look, skin) => join(outDir, `${prefix}-${part}-${look}-${skin}.png`);
  const shrink = async (page, selector, fill) => {
    if (SHOT_SCALE === 1) return;
    await page.evaluate(scaleMascots, { selector, scale: SHOT_SCALE, fill });
    await sleep(400);
  };
  for (const skin of SKINS) {
    for (const look of shotLooks) {
      {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, colorScheme: skin.label });
        context.setDefaultTimeout(180_000);
        try {
          const page = await context.newPage();
          await waitForSidebar(page, look, skin.id);
          // every sidebar mascot fills its box: the drawing is the fit span
          await shrink(page, "[data-sidebar-mascot] [data-mascot-fit]", true);
          const tile = await page.locator(TILE).first().boundingBox();
          await page.screenshot({ path: name("tile", look, skin.label), clip: tile, animations: "disabled" });
          const row = await page.locator("[data-sidebar-bot-row]").first().boundingBox();
          await page.screenshot({ path: name("row", look, skin.label), clip: { x: row.x, y: row.y, width: Math.min(300, row.width), height: row.height }, animations: "disabled" });
          console.log("shot", name("tile", look, skin.label));
        } finally {
          await context.close();
        }
      }
      {
        const context = await browser.newContext({ viewport: { width: 1280, height: 1100 }, deviceScaleFactor: 2, colorScheme: skin.label });
        context.setDefaultTimeout(180_000);
        try {
          const page = await context.newPage();
          await waitForBotPage(page, look, skin.id);
          // the hero's avatar, whatever it lays its drawing out in
          await shrink(page, `${HERO_SELECTOR} > span[aria-hidden] > *`, false);
          await page.locator(HERO_SELECTOR).screenshot({ path: name("hero", look, skin.label), animations: "disabled" });
          const banner = await page.locator("[data-bot-profile-banner]").first().boundingBox().catch(() => null);
          const hero = await page.locator(HERO_SELECTOR).boundingBox();
          if (banner) {
            await page.screenshot({
              path: name("banner", look, skin.label),
              clip: { x: Math.max(0, hero.x - 80), y: Math.max(0, banner.y - 8), width: 520, height: Math.min(900, banner.height + 260) },
              animations: "disabled",
            });
          }
          console.log("shot", name("hero", look, skin.label));
        } finally {
          await context.close();
        }
      }
    }
  }
}

/** Sheets: before and after, one type per row, one sheet per surface and skin. */
async function montage(report) {
  const parts = arg("--montage-parts", "tile,row,hero,banner").split(",").filter(Boolean);
  const looks = arg("--montage-types", "shape-circle,shiba,owl").split(",").filter(Boolean);
  const prefixes = arg("--montage-prefixes", "before,after").split(",").filter(Boolean);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const part of parts) {
      for (const skin of SKINS) {
        const cells = [];
        for (const look of looks) {
          for (const pre of prefixes) {
            const file = join(outDir, `${pre}-${part}-${look}-${skin.label}.png`);
            try {
              cells.push({ label: `${look} ${pre}`, data: (await readFile(file)).toString("base64") });
            } catch {
              /* that pair was never captured */
            }
          }
        }
        if (cells.length < 2) continue;
        const context = await browser.newContext({ viewport: { width: 1600, height: 1200 }, deviceScaleFactor: 2 });
        try {
          const sheet = await context.newPage();
          await sheet.setContent('<body style="margin:0;background:#10151d;color:#e8edf5;font:12px system-ui"><div id="grid" style="display:flex;gap:18px;padding:18px;flex-wrap:wrap;align-items:flex-start"></div></body>');
          await sheet.evaluate(async (entries) => {
            const grid = document.getElementById("grid");
            for (const entry of entries) {
              const cell = document.createElement("div");
              cell.style.cssText = "display:flex;flex-direction:column;gap:6px";
              const title = document.createElement("div");
              title.textContent = entry.label;
              const image = document.createElement("img");
              image.src = `data:image/png;base64,${entry.data}`;
              image.style.cssText = "display:block;image-rendering:pixelated;width:260px;height:auto;background:#0b0f16;border:1px solid #2a3446";
              cell.append(title, image);
              grid.append(cell);
              await image.decode().catch(() => null);
            }
          }, cells);
          const out = join(outDir, `sheet-${prefixes.join("-vs-")}-${part}-${skin.label}.png`);
          await sheet.locator("#grid").screenshot({ path: out });
          (report.sheets ??= []).push(out);
          console.log("sheet", out);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
}

let browser;
let vite;
let cacheDir;
try {
  await mkdir(outDir, { recursive: true });
  if (only === "montage") {
    await montage({ sheets: [] });
  } else {
    const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
    browser = await chromium.launch({ channel: "chrome", headless: true });
    cacheDir = await mkdtemp(join(tmpdir(), "mascot-size-vite-"));
    const serve = `const { createServer } = await import(${JSON.stringify(join(root, "node_modules", "vite", "dist", "node", "index.js"))});
const server = await createServer({ configFile: "vite.gallery.config.ts", cacheDir: ${JSON.stringify(cacheDir)}, server: { host: "127.0.0.1", port: ${port}, strictPort: true } });
await server.listen(); console.log("ready");`;
    vite = spawn(process.execPath, ["--input-type=module", "-e", serve], { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" } });
    let log = "";
    vite.stdout?.on("data", (chunk) => {
      log += chunk;
    });
    vite.stderr?.on("data", (chunk) => {
      log += chunk;
    });
    await waitForServer(sizesUrl(false, "pulsatrix-light"));
    // a throwaway load: Vite optimizes its dependencies on the first visit
    const warm = await browser.newPage();
    warm.setDefaultTimeout(300_000);
    await warm.goto(sizesUrl(false, "pulsatrix-light"), { waitUntil: "load" });
    await warm.waitForSelector("[data-mascot-frame]");
    await sleep(3000);
    await warm.close();

    const report = { prefix, devicePixelRatio: 2, boxSizes: BOX_SIZES, types: TYPES, looks: LOOKS, frames: {}, surfaces: [], sheets: [] };
    if (only === "desktop") await desktop(browser, report);
    else if (only === "ink") await inkTable(browser, report);
    else {
      if (only !== "shots") await measure(browser, report);
      if (only !== "shots") await desktop(browser, report);
      if (only !== "measures") await shots(browser);
    }
    // shots alone measure nothing: an earlier run's numbers stay on disk
    if (only !== "shots") await writeFile(join(outDir, `${prefix}-measure.json`), `${JSON.stringify(report, null, 1)}\n`);
    if (flag("--montage")) await montage(report);
    console.log(JSON.stringify({ frames: Object.fromEntries(Object.entries(report.frames).map(([key, rows]) => [key, rows.length])), surfaces: report.surfaces.length }, null, 1));
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite?.kill("SIGTERM");
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
}
