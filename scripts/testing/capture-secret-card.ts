// Headless captures of the pending custom secret card's saved-key offer
// (2026-12-18): the card with the link, then the open menu, in the default
// skin and the reference-dark, dots, claude and duet skins, in both languages.
// The saved-keys list is answered by a page route with id-and-name items only;
// no key value exists anywhere in this run. Nothing opens a window.
//   node --experimental-strip-types scripts/testing/capture-secret-card.ts <outDir>
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { launchVerificationServer } from "../control-omb.ts";
import { mountPreview, type MountedPreview } from "./preview-fixture.ts";

const outDir = resolve(process.argv[2] ?? ".scratch/secret-card");
mkdirSync(outDir, { recursive: true });

const SKINS = ["pulsatrix", "reference-dark", "dots-light", "claude-light", "duet-light"] as const;
const key = (id: string, name: string) => ({
  id, kind: "apiKey", name, domains: [],
  hasPassword: false, hasTotp: false, hasApiKey: true, hasNotes: false,
  source: "local", grants: [{ botId: "wren", mode: "always", grantedAt: 1 }],
  createdAt: 1, updatedAt: 1,
});
// Six keys, so the 160px menu has somewhere to land over the notes under the card.
const listing = {
  items: [
    key("k1", "Shop webhook key"),
    key("k2", "Deploy hook key"),
    key("k3", "Billing token"),
    key("k4", "Status page key"),
    key("k5", "Mail relay key"),
    key("k6", "Archive signing key"),
  ],
  onePassword: { available: false, reason: "absent" },
};

const browser = await chromium.launch({ headless: true, channel: "chrome", ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath: process.env.SAGAX_CAPTURE_CHROME } : {}) });
const fixture = await launchVerificationServer();
let ui: MountedPreview | undefined;
try {
  ui = await mountPreview(fixture, { entry: "/src/testing/secret-card.tsx", route: "/__secret-card.html", title: "Saved-key offer", logLevel: "error" });
  const page = await browser.newPage({ viewport: { width: 720, height: 900 }, deviceScaleFactor: 2 });
  await page.route("**/api/me/credentials/list", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(listing) }));
  for (const skin of SKINS) {
    for (const lang of ["en", "fr"] as const) {
      await page.goto(`${ui.previewUrl}?skin=${encodeURIComponent(skin)}&lang=${lang}`, { waitUntil: "load" });
      const link = page.getByRole("button", { name: lang === "fr" ? "Utiliser une clé enregistrée" : "Use a saved one" });
      await link.waitFor();
      const frame = page.locator("[data-capture-frame]");
      const before = `${outDir}/secret-card-${skin}-${lang}-link.png`;
      await frame.screenshot({ path: before });
      console.log(`wrote ${before}`);
      await link.click();
      await page.getByRole("menu").waitFor();
      // The frame is taller than the card, so the overlay menu and the notes it covers are both in the shot.
      const after = `${outDir}/secret-card-${skin}-${lang}-menu.png`;
      await frame.screenshot({ path: after });
      console.log(`wrote ${after}`);
    }
  }
} finally {
  await ui?.close();
  await fixture.close();
  await browser.close();
}