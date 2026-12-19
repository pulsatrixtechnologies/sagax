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
const listing = {
  items: [
    {
      id: "k1", kind: "apiKey", name: "Shop webhook key", domains: [],
      hasPassword: false, hasTotp: false, hasApiKey: true, hasNotes: false,
      source: "local", grants: [{ botId: "wren", mode: "always", grantedAt: 1 }],
      createdAt: 1, updatedAt: 1,
    },
    {
      id: "k2", kind: "apiKey", name: "Deploy hook key", domains: [],
      hasPassword: false, hasTotp: false, hasApiKey: true, hasNotes: false,
      source: "local", grants: [{ botId: "wren", mode: "always", grantedAt: 1 }],
      createdAt: 1, updatedAt: 1,
    },
  ],
  onePassword: { available: false, reason: "absent" },
};

const browser = await chromium.launch({ headless: true, channel: "chrome", ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath: process.env.SAGAX_CAPTURE_CHROME } : {}) });
const fixture = await launchVerificationServer();
let ui: MountedPreview | undefined;
try {
  ui = await mountPreview(fixture, { entry: "/src/testing/secret-card.tsx", route: "/__secret-card.html", title: "Saved-key offer", logLevel: "error" });
  const page = await browser.newPage({ viewport: { width: 620, height: 420 }, deviceScaleFactor: 2 });
  await page.route("**/api/me/credentials/list", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(listing) }));
  for (const skin of SKINS) {
    for (const lang of ["en", "fr"] as const) {
      await page.goto(`${ui.previewUrl}?skin=${encodeURIComponent(skin)}&lang=${lang}`, { waitUntil: "load" });
      const link = page.getByRole("button", { name: lang === "fr" ? "Utiliser une clé enregistrée" : "Use a saved one" });
      await link.waitFor();
      const card = page.locator("[data-ask-card='pending']");
      const before = `${outDir}/secret-card-${skin}-${lang}-link.png`;
      await card.screenshot({ path: before });
      console.log(`wrote ${before}`);
      await link.click();
      await page.getByRole("menu").waitFor();
      const after = `${outDir}/secret-card-${skin}-${lang}-menu.png`;
      await card.screenshot({ path: after });
      console.log(`wrote ${after}`);
    }
  }
} finally {
  await ui?.close();
  await fixture.close();
  await browser.close();
}