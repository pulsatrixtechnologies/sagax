// Headless captures of the session card's statistics fold (2026-12-16,
// maquette A): the real RemoteSessionCard, folded and open, in the light and
// the dark skin. Nothing opens a window.
//   node --experimental-strip-types scripts/testing/capture-remote-stats.ts <outDir>
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { launchVerificationServer } from "../control-omb.ts";
import { mountPreview, type MountedPreview } from "./preview-fixture.ts";

const outDir = resolve(process.argv[2] ?? ".scratch/remote-stats");
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true, channel: "chrome", ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath: process.env.SAGAX_CAPTURE_CHROME } : {}) });
const fixture = await launchVerificationServer();
let ui: MountedPreview | undefined;
try {
  ui = await mountPreview(fixture, { entry: "/src/testing/remote-stats.tsx", route: "/__remote-stats.html", title: "Session card statistics", logLevel: "error" });
  const page = await browser.newPage({ viewport: { width: 620, height: 1150 }, deviceScaleFactor: 2 });
  for (const skin of ["pulsatrix-light", "midnight"]) {
    await page.goto(`${ui.previewUrl}?skin=${encodeURIComponent(skin)}&lang=fr`, { waitUntil: "load" });
    await page.waitForSelector("[data-remote-stats-toggle]");
    await page.waitForTimeout(400);
    const folded = `${outDir}/stats-folded-${skin === "pulsatrix-light" ? "light" : "dark"}.png`;
    await page.screenshot({ path: folded });
    console.log(`wrote ${folded}`);
    await page.click("[data-remote-stats-toggle]");
    await page.waitForSelector("[data-remote-stats]");
    await page.waitForTimeout(400);
    const open = `${outDir}/stats-open-${skin === "pulsatrix-light" ? "light" : "dark"}.png`;
    await page.screenshot({ path: open });
    console.log(`wrote ${open}`);
  }
} finally {
  await ui?.close();
  await fixture.close();
  await browser.close();
}