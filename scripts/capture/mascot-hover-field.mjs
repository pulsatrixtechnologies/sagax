#!/usr/bin/env node
/**
 * The floating mascot without its column of buttons (#11704), from its real
 * window page (src/gallery/mascot-hover-field.html): its states under a real
 * pointer, light and dark, and the field coming out and leaving measured frame
 * by frame. Headless Chromium only, no visible window.
 * Usage: node scripts/capture/mascot-hover-field.mjs --base URL --out DIR [--lang fr] [--chrome PATH]
 * --base: a running gallery server (pnpm exec vite --config vite.gallery.config.ts --port N).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const arg = (name, fallback) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : fallback; };
const base = arg("--base");
const outDir = resolve(arg("--out", ""));
if (!base || !arg("--out")) throw new Error("--base and --out are required");
await mkdir(outDir, { recursive: true });
const lang = arg("--lang", "fr");
const chrome = arg("--chrome") ?? process.env.SAGAX_VERIFY_BROWSER_CHROME;
const browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}) });
const SKINS = [["light", "pulsatrix-light"], ["dark", "pulsatrix"]];
const report = { chromium: browser.version(), errors: [], facts: {} };

const open = async (tone, skin, query = {}, options = {}) => {
  const context = await browser.newContext({ viewport: { width: 352, height: 520 }, deviceScaleFactor: 2, locale: lang, ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => { report.errors.push(`${tone}: ${error.message}`); });
  await page.goto(`${base}/src/gallery/mascot-hover-field.html?${new URLSearchParams({ skin, lang, ...query })}`, { waitUntil: "load" });
  await page.waitForSelector(".fb-body svg, .fb-body img, .fb-body canvas", { timeout: 90_000 });
  await page.mouse.move(4, 4);
  await page.waitForTimeout(900);
  const body = () => page.evaluate(() => { const box = document.querySelector(".fb-body").getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height * 0.6, width: Math.round(box.width) }; });
  const over = async () => { const at = await body(); await page.mouse.move(at.x, at.y); await page.waitForTimeout(700); };
  const off = async () => { await page.mouse.move(4, 4); await page.waitForTimeout(900); };
  const press = async () => { await over(); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(300); };
  const has = (selector) => page.evaluate((value) => Boolean(document.querySelector(value)), selector);
  const shot = (state) => page.screenshot({ path: join(outDir, `after-${tone}-${state}.png`) });
  const arrive = () => page.evaluate(() => window.__mascot.arrive());
  return { context, page, body, over, off, press, has, shot, arrive };
};
/** The opacity the character is drawn at: its own and every ancestor's, multiplied. */
const mascotOpacity = (page) => page.evaluate(() => { let value = 1; for (let node = document.querySelector(".fb-body"); node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity); return value; });

/** One crossing: every frame's time and the field's opacity and place on it, and what it cost in layouts. */
const crossing = async (page, x, y) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const count = async () => (await cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "LayoutCount").value;
  const idleFrom = await count();
  await page.waitForTimeout(900);
  const idleLayouts = (await count()) - idleFrom;
  const resizes = await page.evaluate(() => window.__mascot.resizes);
  await page.evaluate(() => {
    const field = document.querySelector(".fb-reply-call");
    const frames = [];
    const start = performance.now();
    window.__frames = new Promise((done) => {
      const step = (at) => {
        const style = getComputedStyle(field);
        frames.push({ at: Math.round((at - start) * 10) / 10, opacity: Math.round(Number(style.opacity) * 100) / 100 });
        if (at - start < 900) requestAnimationFrame(step); else done(frames);
      };
      requestAnimationFrame(step);
    });
  });
  const from = await count();
  await page.mouse.move(x, y);
  const frames = await page.evaluate(() => window.__frames);
  const layouts = (await count()) - from;
  const deltas = frames.slice(1).map((frame, index) => Math.round((frame.at - frames[index].at) * 10) / 10);
  return { frames: frames.length, worstFrameMs: Math.max(...deltas), over20ms: deltas.filter((ms) => ms > 20).length, layouts, idleLayouts, windowResizes: (await page.evaluate(() => window.__mascot.resizes)) - resizes, deltasMs: deltas, opacity: frames.map((frame) => frame.opacity) };
};

for (const [tone, skin] of SKINS) {
  const { context, page, body, over, off, press, has, shot, arrive } = await open(tone, skin);
  const fact = (report.facts[tone] = {});
  await shot("01-rest");
  fact.restWidth = (await body()).width;
  fact.column = await has(".fb-controls, [role=toolbar]");
  await over(); fact.hoverWidth = (await body()).width; await shot("02-hover"); await off();
  await arrive(); await page.waitForTimeout(130); await shot("03-arriving");
  await page.waitForTimeout(800); await shot("04-one-request");
  await arrive(); await page.waitForTimeout(5600); await shot("05-two-requests");
  await over(); await shot("06-requests-hover");
  await page.click("[data-mascot-badge]"); await page.waitForTimeout(60); await shot("07-card-opening");
  await page.waitForTimeout(600); await shot("08-card");
  fact.cardOpen = await has("[data-tray]");
  fact.grownUnderCard = await has(".fb-stage[data-hover]");
  await page.click(".fb-tray header button"); await page.waitForTimeout(500);
  fact.cardClosed = !(await has("[data-tray]"));
  await off(); await shot("09-card-closed");
  fact.widthAfterCard = (await body()).width;
  fact.interactiveAtRest = await page.evaluate(() => window.__mascot.interactive.at(-1));
  await press(); await off(); await shot("10-field-requests");
  await page.click("[data-pill-bell]"); await page.waitForTimeout(500); fact.bellOpensCard = await has("[data-tray]");
  await page.keyboard.press("Escape"); await page.waitForTimeout(400); fact.escapeCloses = !(await has("[data-tray]"));
  await page.evaluate(() => window.__mascot.reset()); await page.waitForTimeout(400);
  await press(); await off(); await shot("11-field");
  await page.click("[data-call-start]"); await page.waitForTimeout(600); await off(); await shot("12-call");
  await page.click("[data-voice-end]"); await page.waitForTimeout(400);
  await over(); await page.click("[data-pill-bell]"); await page.waitForTimeout(500); await shot("13-activity-nothing-waits");
  fact.mascotOpacity = await mascotOpacity(page);
  await context.close();

  const head = await open(tone, skin, { card: "head" });
  await head.arrive(); await head.page.waitForTimeout(700); await head.page.click("[data-mascot-badge]"); await head.page.waitForTimeout(600); await head.shot("14-card-over-head"); await head.context.close();
  for (const edge of ["left", "right"]) {
    const side = await open(tone, skin, { edge });
    await side.arrive(); await side.page.waitForTimeout(500); await side.shot(`15-edge-${edge}-words`);
    await side.over(); await side.page.waitForTimeout(200); await side.shot(`16-edge-${edge}-hover`); await side.context.close();
  }
}
{
  const { context, page, body } = await open("dark", "pulsatrix");
  const at = await body();
  report.enter = await crossing(page, at.x, at.y);
  report.leave = await crossing(page, 4, 4);
  // typed by hand: the field takes the keyboard from under the pointer and stays once it left
  await page.mouse.move(at.x, at.y); await page.waitForTimeout(500);
  await page.click("input.fb-reply-field"); await page.keyboard.type("Bonjour"); await page.mouse.move(4, 4); await page.waitForTimeout(1200);
  report.typed = await page.evaluate(() => ({ shown: Boolean(document.querySelector("[data-peek][data-shown]")), text: document.querySelector("input.fb-reply-field").value }));
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  report.escapePutsAway = await page.evaluate(() => !document.querySelector("[data-peek][data-shown]"));
  await context.close();
  const still = await open("reduced", "pulsatrix", { reduced: "1" }, { reducedMotion: "reduce" });
  await still.arrive(); await still.over();
  report.reducedRunning = await still.page.evaluate(() => document.getAnimations().filter((item) => item.playState === "running" && item.effect?.target?.closest?.(".fb-badge-holder, .fb-reply-call, .fb-tray")).length);
  await still.context.close();
}
await browser.close();
await writeFile(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report));
if (report.errors.length) process.exitCode = 1;
