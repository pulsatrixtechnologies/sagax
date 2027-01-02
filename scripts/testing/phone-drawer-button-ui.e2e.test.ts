// The phone drawer menu button on the real page (#10001), in a real browser:
// the app shell gallery (src/gallery/app-shell-sidebar.html) at 390 px, the
// width where the sidebar becomes a drawer and the button appears.
//
// What is checked, in every skin the app offers:
//   - the glyph clears 3:1 on the disc it sits on (WCAG 1.4.11, a pictogram):
//     the glyph's own colour composited over the disc's fill, read from the
//     computed styles, never from a second copy of the palette;
//   - the 36px disc at left-3 overlaps nothing of the chat header: the title
//     pill and its avatar keep clear of it.
// The drag region's no-drag twin sits in the shell, not in this gallery's
// frame; its size is guarded at the source instead.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME,
// or the system Chrome. Without one it is skipped with a notice;
// SAGAX_UI_E2E=1 makes the missing browser a failure.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { relativeLuminance, toHex } from "../../src/lib/color-contrast.ts";
import { SKIN_IDS } from "../../src/lib/skins.ts";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
// A path only counts when the file is there: Playwright's own cache may point
// at a browser this machine never downloaded, and then the system Chrome (the
// `chrome` channel) is what draws the page.
const executablePath = [process.env.SAGAX_CAPTURE_CHROME, (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})()].find((path) => Boolean(path) && existsSync(path)) ?? "";
const available = Boolean(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping phone drawer button ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

/** A free port this test opens itself (never 5173). */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => done(port));
    });
  });
}

async function waitForServer(url: string, ms = 120_000) {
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


const probe = (page: Page) => page.evaluate(() => {
  const box = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, right: r.right, bottom: r.bottom };
  };
  const button = document.querySelector<HTMLElement>("[data-drawer-button]")!;
  const svg = button.querySelector("svg")!;
  const twin = document.querySelector<HTMLElement>("[data-drawer-button-no-drag]");
  const b = box(button);
  const touched: string[] = [];
  for (const el of document.querySelectorAll("[data-chat-header-start], [data-chat-header-center], [data-chat-header-start] *, [data-chat-header-center] *")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    // Only the shadow's mask extends past the owl. Still check the owl and
    // any shadow that can take a press or loses its mask.
    if (el.matches('[data-owl-shadow][aria-hidden="true"]') && getComputedStyle(el).pointerEvents === "none" && getComputedStyle(el).maskImage !== "none") continue;
    if (r.left < b.right && b.x < r.right && r.top < b.bottom && b.y < r.bottom) touched.push(el.getAttribute("data-chat-header-align") ?? el.tagName.toLowerCase());
  }
  return {
    glyph: getComputedStyle(svg).color,
    disc: getComputedStyle(button).backgroundColor,
    button: b,
    twin: twin ? box(twin) : null,
    touched,
  };
});

/** `rgb()/rgba()/color(srgb ...)` as Chrome reports a computed colour. */
function parseColor(value: string): { r: number, g: number, b: number, a: number } {
  const rgba = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(value.trim());
  if (rgba) return { r: +rgba[1], g: +rgba[2], b: +rgba[3], a: rgba[4] === undefined ? 1 : +rgba[4] };
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\)$/.exec(value.trim());
  if (srgb) return { r: +srgb[1] * 255, g: +srgb[2] * 255, b: +srgb[3] * 255, a: srgb[4] === undefined ? 1 : parseFloat(srgb[4]) * (srgb[4].endsWith("%") ? 2.55 : 1) };
  throw new Error(`unparsed computed colour: ${value}`);
}

/** `fg` painted over the opaque `bg`, as the browser composites it. */
function composite(fg: { r: number, g: number, b: number, a: number }, bg: { r: number, g: number, b: number, a: number }) {
  return toHex({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
  });
}

const contrast = (fg: string, bg: string) => {
  const hi = Math.max(relativeLuminance(fg), relativeLuminance(bg));
  const lo = Math.min(relativeLuminance(fg), relativeLuminance(bg));
  return (hi + 0.05) / (lo + 0.05);
};

suite("the phone drawer menu button on the real page (#10001)", () => {
  let vite: ChildProcess | undefined;
  let browser: Browser | undefined;
  let page: Page;
  const errors: string[] = [];
  let base = "";

  beforeAll(async () => {
    const port = await freePort();
    vite = spawn(process.execPath, [join(ROOT, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
      { cwd: ROOT, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" }, detached: true });
    base = `http://127.0.0.1:${port}/src/gallery/app-shell-sidebar.html`;
    await waitForServer(base);
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: "chrome" }) });
    page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    page.setDefaultTimeout(120_000);
    // The gallery's first load pays vite's cold dependency pass; warm it here
    // so no skin's measurement carries it.
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 240_000 }).catch(() => {});
    page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
  }, 300_000);

  afterAll(async () => {
    await browser?.close();
    if (vite?.pid) process.kill(-vite.pid);
  }, 60_000);

  const open = async (skin: string) => {
    await page.goto(`${base}?skin=${skin}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-drawer-button] svg");
    await page.waitForSelector("[data-chat-header-center]");
  };

  it("every skin gives the glyph 3:1 on the disc it sits on", async () => {
    const ratios: string[] = [];
    await open("pulsatrix");
    for (const skin of SKIN_IDS) {
      // Swap the skin on the loaded page: a cold load of every skin's gallery
      // page is what makes one skin's measurement time out, and the worn skin
      // is all the disc and glyph read from.
      // The skin is a block of custom properties keyed on [data-skin], so
      // wearing the next skin is one attribute: no module round-trip, and no
      // cold load of another gallery page (which is what made a skin's
      // measurement time out).
      await page.evaluate((id) => document.documentElement.setAttribute("data-skin", id), skin);
      await page.waitForTimeout(300);
      const p = await probe(page);
      const glyph = composite(parseColor(p.glyph), parseColor(p.disc));
      const ratio = contrast(glyph, toHex(parseColor(p.disc)));
      ratios.push(`${skin} ${ratio.toFixed(2)}`);
      expect(ratio, `${skin}: glyph ${p.glyph} on disc ${p.disc}`).toBeGreaterThanOrEqual(3);
    }
    expect(ratios.join(", ")).toContain(SKIN_IDS[0]);
  }, 300_000);

  it("the disc overlaps nothing of the chat header", async () => {
    await open("pulsatrix-light");
    const p = await probe(page);
    expect(p.touched, `the disc touches ${p.touched.join(", ")}`).toEqual([]);
  }, 300_000);

  // The drag region's no-drag twin lives in the shell, not in this gallery's
  // frame, so its size is guarded at the source (drawer-button-reserve).

  it("the disc sits on the centre line of the header's controls, in every layout", async () => {
    for (const layout of ["sagax", "claude", "grok", "dots"]) {
      await open("sagax-light");
      await page.evaluate((id) => localStorage.setItem("sagax.interfaceLayout.v1", id), layout);
      await open("sagax-light");
      const lines = await page.evaluate(() => {
        const centre = (el: Element) => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
        return {
          disc: centre(document.querySelector("[data-drawer-button]")!),
          header: [...document.querySelectorAll("[data-chat-header-bar] button")]
            .filter((el) => el.getBoundingClientRect().width > 0).map(centre),
        };
      });
      expect(lines.header.length, `${layout}: the header has controls`).toBeGreaterThan(0);
      for (const y of lines.header) expect(Math.abs(y - lines.disc), `${layout}: header control at ${y}, disc at ${lines.disc}`).toBeLessThanOrEqual(0.5);
    }
    await page.evaluate(() => localStorage.removeItem("sagax.interfaceLayout.v1"));
  }, 300_000);

  it("a banded page with no header makes its strip tall enough for the disc", async () => {
    await open("pulsatrix-light");
    const edges = await page.evaluate(() => {
      // My profile's shape: the navy strip, then a banner, no `.content-topbar`.
      const main = document.createElement("main");
      main.innerHTML = '<div class="content-topbar-strip"></div><div></div>';
      document.querySelector(".app-shell-row")!.append(main);
      return {
        strip: main.firstElementChild!.getBoundingClientRect().height,
        disc: document.querySelector("[data-drawer-button]")!.getBoundingClientRect().bottom,
      };
    });
    expect(edges.strip).toBeGreaterThanOrEqual(edges.disc);
  }, 300_000);

  it("keyboard focus wears a two-colour ring, so one of them shows on any banner", async () => {
    await open("pulsatrix");
    await page.focus("[data-chat-header-bar] button");
    await page.keyboard.press("Tab");
    await page.locator("[data-drawer-button]").focus();
    for (const skin of SKIN_IDS) {
      await page.evaluate((id) => document.documentElement.setAttribute("data-skin", id), skin);
      await page.waitForTimeout(300);
      // the two drawn layers (Tailwind's empty layers are transparent), each
      // painted over mid grey so the browser resolves whatever colour space
      const { shadow, colours, outline } = await page.evaluate(() => {
        const value = getComputedStyle(document.querySelector("[data-drawer-button]")!).boxShadow;
        const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        const painted = value.split(/,(?![^(]*\))/).flatMap((layer) => {
          const found = /^\s*(.*?\))\s+0px 0px 0px ([\d.]+)px/.exec(layer);
          if (!found || Number(found[2]) === 0) return [];
          context.fillStyle = "rgb(128,128,128)";
          context.fillRect(0, 0, 1, 1);
          context.fillStyle = found[1]!;
          context.fillRect(0, 0, 1, 1);
          const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
          return [{ r: r!, g: g!, b: b!, a: 1 }];
        });
        const outline = getComputedStyle(document.querySelector("[data-drawer-button]")!).outlineColor;
        return { shadow: value, colours: painted, outline };
      });
      expect(outline, `${skin}: the app's outline must not cover the ring`).toBe("rgba(0, 0, 0, 0)");
      expect(colours.length, `${skin}: ${shadow}`).toBe(2);
      const [inner, outer] = colours.map((c) => toHex(c));
      expect(contrast(inner!, outer!), `${skin}: ring colours ${inner} / ${outer}`).toBeGreaterThanOrEqual(3);
    }
  }, 300_000);

  it("the page draws without errors", () => {
    expect(errors).toEqual([]);
  });
});