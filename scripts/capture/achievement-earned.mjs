#!/usr/bin/env node
/**
 * Headless screenshots of the earned notification (my profile v2, lot 7,
 * M-20261207-036): the banner at three quarters of the window, the four tiers,
 * dark and light, over a conversation and over My profile, and at 390 px where
 * it must never sit over the message box. Each shot is checked: the banner's
 * centre within a few pixels of 75% of the window's height, and at 390 px no
 * overlap with the composer. Headless Chromium only: no window opens.
 * Usage: node scripts/capture/achievement-earned.mjs [--out DIR] [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "achievement-earned"));
const port = Number(arg("--port") ?? 5296);

// One id per tier (points under 20, 20 to 49, 50 to 99, 100 and over).
const TIERS = [
  { id: "first-words", tier: "common" },
  { id: "multitasker", tier: "rare" },
  { id: "clockwork", tier: "epic" },
  { id: "month-streak", tier: "legendary" },
];
const SKINS = [{ id: "pulsatrix", label: "dark" }, { id: "daylight", label: "light" }];
const FINDINGS = [];

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

/** The banner's box and the window's height, once it has landed and settled. */
async function bannerBox(page) {
  await page.waitForSelector("[data-achievement-toast]", { timeout: 10_000 });
  await page.waitForTimeout(900); // past the 420ms pop-in, well inside the 4200ms stay
  return page.evaluate(() => {
    const toast = document.querySelector("[data-achievement-toast]");
    const box = toast?.getBoundingClientRect();
    const composer = document.querySelector("[data-composer-box]")?.getBoundingClientRect();
    return box ? { top: box.top, bottom: box.bottom, height: box.height, viewport: innerHeight, width: innerWidth, composer: composer ? { top: composer.top, bottom: composer.bottom } : null } : null;
  });
}

function check(name, box) {
  if (!box) { FINDINGS.push(`${name}: no banner`); return; }
  const centre = (box.top + box.bottom) / 2;
  const expected = box.viewport * 0.75;
  if (Math.abs(centre - expected) > Math.max(12, box.height)) {
    FINDINGS.push(`${name}: banner centre ${Math.round(centre)}px is not 75% of ${box.viewport}px (${Math.round(expected)}px)`);
  }
  if (box.top < 0 || box.bottom > box.viewport) FINDINGS.push(`${name}: banner outside the window (${Math.round(box.top)}..${Math.round(box.bottom)} of ${box.viewport})`);
  if (box.composer && box.bottom > box.composer.top && box.top < box.composer.bottom) {
    FINDINGS.push(`${name}: banner overlaps the message box (${Math.round(box.top)}..${Math.round(box.bottom)} over ${Math.round(box.composer.top)}..${Math.round(box.composer.bottom)})`);
  }
}

const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
  // its own process group: stopping the group stops vite too
  detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

try {
  const base = `http://127.0.0.1:${port}/src/gallery/achievement-earned.html`;
  await waitForServer(base);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });

  // the four tiers, dark and light, over a conversation
  for (const skin of SKINS) {
    for (const { id, tier } of TIERS) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
      await page.goto(`${base}?back=chat&achievement=${id}&skin=${skin.id}&lang=en`, { waitUntil: "load" });
      const box = await bannerBox(page);
      check(`chat/${skin.label}/${tier}`, box);
      await page.screenshot({ path: join(outDir, `after-chat-${skin.label}-${tier}.png`) });
      await page.close();
    }
  }

  // over the profile, one per tier (the placement does not depend on the tier, one skin shows it)
  for (const { id, tier } of TIERS) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
    await page.goto(`${base}?back=profile&achievement=${id}&skin=pulsatrix&lang=en`, { waitUntil: "load" });
    const box = await bannerBox(page);
    check(`profile/dark/${tier}`, box);
    await page.screenshot({ path: join(outDir, `after-profile-dark-${tier}.png`) });
    await page.close();
  }

  // 390 px, both skins, dark and light: never over the message box
  for (const skin of SKINS) {
    for (const back of ["chat", "profile"]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
      await page.goto(`${base}?back=${back}&achievement=first-words&skin=${skin.id}&lang=en`, { waitUntil: "load" });
      const box = await bannerBox(page);
      check(`390/${back}/${skin.label}`, box);
      await page.screenshot({ path: join(outDir, `after-390-${back}-${skin.label}.png`) });
      await page.close();
    }
  }

  await browser.close();
  console.log(`screenshots in ${outDir}`);
  if (FINDINGS.length) {
    console.error(`findings:\n- ${FINDINGS.join("\n- ")}`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  try { process.kill(-vite.pid, "SIGTERM"); } catch { vite.kill("SIGTERM"); }
}