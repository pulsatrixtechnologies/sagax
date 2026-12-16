// Headless captures of a room's "@" list with the viewer's team rows
// (Refs #5722, mockup A): the full list and a filtered one, each in light
// and dark, from the app's real mention menu. Nothing opens a window.
//   node --experimental-strip-types scripts/testing/capture-room-teams.ts <outDir>
// Each skin and language: the light and dark pair of one family.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { launchVerificationServer } from "../control-omb.ts";
import { mountPreview, type MountedPreview } from "./preview-fixture.ts";

const outDir = resolve(process.argv[2] ?? ".scratch/room-teams");
const lang = process.argv[3] ?? "fr";
mkdirSync(outDir, { recursive: true });

/** The light and dark skin of one family: the pair the appearance picker
 * offers as "Auto" follows the system. */
const SKINS = [["pulsatrix-light", "pulsatrix"], ["atelier", "foundry"]] as const;

const browser = await chromium.launch({ colorScheme: "light", headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath: process.env.SAGAX_CAPTURE_CHROME } : {}) });
const fixture = await launchVerificationServer();
let ui: MountedPreview | undefined;
try {
  ui = await mountPreview(fixture, { entry: "/src/testing/room-teams.tsx", route: "/__room-teams.html", title: "Room @ list with teams", logLevel: "error" });
  const page = await browser.newPage({ viewport: { width: 800, height: 460 }, deviceScaleFactor: 2 });
  for (const [light, dark] of SKINS) {
    for (const skin of [light, dark]) {
      await page.goto(`${ui.previewUrl}?skin=${encodeURIComponent(skin)}&lang=${encodeURIComponent(lang)}`, { waitUntil: "load" });
      await page.waitForSelector("[role=listbox]");
      await page.waitForTimeout(400);
      const file = `${outDir}/mention-teams-${skin === light ? "light" : "dark"}-${lang}.png`;
      await page.screenshot({ path: file });
      console.log(`wrote ${file}`);
    }
  }
} finally {
  await ui?.close();
  await fixture.close();
  await browser.close();
}