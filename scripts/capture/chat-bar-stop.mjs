#!/usr/bin/env node
/**
 * Headless captures for #6316: the chat bar while a turn runs, the real
 * ChatView (src/gallery/chat-bar-stop.tsx). Desktop (1100 wide, a mouse):
 * the pointer away, over the model chip (its tooltip text is printed), over
 * the activity line, and while the reply streams. iPhone width (390, touch,
 * no hover): the activity line as drawn, and while the reply streams. Playwright channel chrome, no visible window.
 * Usage: node scripts/capture/chat-bar-stop.mjs --out DIR [--port N] [--prefix before|after]
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outArg = arg("--out");
if (!outArg) throw new Error("Pass --out DIR (captures stay out of the repository).");
const outDir = resolve(outArg);
const port = Number(arg("--port", "5361"));
const prefix = arg("--prefix", "after");
if (port < 5300 || port > 5399) throw new Error("Use a port from 5300 to 5399.");
const skins = [
  { id: "pulsatrix-light", label: "light" },
  { id: "pulsatrix", label: "dark" },
];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      /* retry */
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(
  process.execPath,
  [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
const notes = [];
try {
  const base = `http://127.0.0.1:${port}/src/gallery/chat-bar-stop.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  // the bar and the line above it, at the bottom of the chat
  const shoot = async (page, name, height) => {
    const size = page.viewportSize();
    const file = join(outDir, `${prefix}-${name}.png`);
    await page.screenshot({ path: file, clip: { x: 0, y: size.height - height, width: size.width, height } });
    console.log(file);
  };
  for (const { id, label } of skins) {
    const desktop = await browser.newPage({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 2 });
    await desktop.goto(`${base}?skin=${id}&lang=en`, { waitUntil: "networkidle" });
    await desktop.waitForSelector("[data-turn-presence-slot] .turn-presence");
    await desktop.waitForTimeout(600);
    await desktop.mouse.move(5, 5);
    await shoot(desktop, `desktop-${label}-away`, 220);
    const chip = desktop.locator('[data-composer-model-chip] [data-tour="model"]');
    if (await chip.count()) {
      notes.push(`${label} chip text: ${(await chip.innerText()).trim()}`);
      notes.push(`${label} chip title: ${JSON.stringify(await chip.getAttribute("title"))}`);
      await chip.hover();
      await desktop.waitForTimeout(300);
      await shoot(desktop, `desktop-${label}-chip-hover`, 220);
    }
    notes.push(`${label} stop circle in the bar: ${await desktop.locator("[data-composer-stop]").count()}`);
    // the pointer over the line itself (a real move, as a person's mouse)
    const line = await desktop.locator("[data-turn-presence-slot] [data-bot-activity]").boundingBox();
    await desktop.mouse.move(line.x + line.width / 2, line.y + line.height / 2);
    await desktop.waitForTimeout(300);
    await shoot(desktop, `desktop-${label}-line-hover`, 220);
    const stop = desktop.locator("[data-turn-stop]");
    if (await stop.count()) {
      notes.push(`${label} line Stop opacity on hover: ${await stop.evaluate((node) => getComputedStyle(node).opacity)}`);
      await desktop.mouse.move(5, 5);
      await desktop.waitForTimeout(300);
      notes.push(`${label} line Stop opacity away: ${await stop.evaluate((node) => getComputedStyle(node).opacity)}`);
      await stop.click({ force: true });
      notes.push(`${label} Stop sends: ${JSON.stringify(await desktop.evaluate(() => window.__sent.filter((action) => action.type === "interrupt")))}`);
    }
    // the reply streams as its bubble: the line steps aside, its Stop keeps its place
    await desktop.goto(`${base}?skin=${id}&lang=en&stream=1`, { waitUntil: "networkidle" });
    await desktop.waitForSelector("[data-turn-stop-only] [data-turn-stop]");
    await desktop.waitForTimeout(600);
    await desktop.mouse.move(5, 5);
    await shoot(desktop, `desktop-${label}-streaming-away`, 260);
    const place = await desktop.locator("[data-turn-stop-only] [data-turn-stop]").boundingBox();
    await desktop.mouse.move(place.x + place.width / 2, place.y + place.height / 2);
    await desktop.waitForTimeout(300);
    await shoot(desktop, `desktop-${label}-streaming-hover`, 260);
    notes.push(`${label} streaming: line drawn ${await desktop.locator("[data-turn-presence-slot] [data-bot-activity]").count()}, Stop opacity on hover ${await desktop.locator("[data-turn-stop]").evaluate((node) => getComputedStyle(node).opacity)}`);
    await desktop.close();

    const context = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const phone = await context.newPage();
    await phone.goto(`${base}?skin=${id}&lang=en`, { waitUntil: "networkidle" });
    await phone.waitForSelector("[data-turn-presence-slot] .turn-presence");
    await phone.waitForTimeout(600);
    await shoot(phone, `iphone-${label}`, 200);
    const phoneStop = phone.locator("[data-turn-stop]");
    if (await phoneStop.count()) notes.push(`${label} iPhone-width Stop opacity: ${await phoneStop.evaluate((node) => getComputedStyle(node).opacity)}`);
    await phone.goto(`${base}?skin=${id}&lang=en&stream=1`, { waitUntil: "networkidle" });
    await phone.waitForSelector("[data-turn-stop-only] [data-turn-stop]");
    await phone.waitForTimeout(600);
    await shoot(phone, `iphone-${label}-streaming`, 260);
    await context.close();
  }
  await writeFile(join(outDir, `${prefix}-notes.txt`), `${notes.join("\n")}\n`);
  console.log(notes.join("\n"));
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
