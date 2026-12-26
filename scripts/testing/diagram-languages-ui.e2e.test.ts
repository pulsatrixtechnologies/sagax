// A Mermaid diagram draws in every language the app offers, in the BUILT app:
// a real server (the verification fixture, fake engine), the built client it
// serves and a headless browser (#10909). Only the build has the case: there
// the diagram's page shares a chunk that waits for the language pack, so its
// load event fires before it can draw.
//
// Needs the built client (pnpm exec vite build, or SAGAX_DIAGRAM_UI_DIST) and a
// Chromium for Playwright, or SAGAX_CAPTURE_CHROME; SAGAX_UI_E2E=1 makes a
// missing one a failure. SAGAX_DIAGRAM_UI_OUT also keeps French captures of the
// four layouts, light and dark, wide and phone.
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../control-omb.ts";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY } from "../../src/lib/interface-layout.ts";
import { completionPatch } from "../../src/lib/onboarding.ts";
import { localeChoices } from "../../src/locales/index.ts";
import { fixtureApi } from "./preview-fixture.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = process.env.SAGAX_DIAGRAM_UI_DIST || join(root, "dist");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const ready = existsSync(join(dist, "index.html")) && Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!ready && !required) console.log("skipping diagram-languages ui e2e: it needs the built client and a Chromium for Playwright");
const outDir = process.env.SAGAX_DIAGRAM_UI_OUT;

const REPLY = "Voici le parcours.\n\n```mermaid\nflowchart LR\n  A[Demande] --> B{Complet ?}\n  B -->|Oui| C[Traitement]\n  B -->|Non| D[Question]\n  D --> A\n```\n\nTu peux l'exporter.";

describe.skipIf(!ready && !required)("a diagram in the built app", () => {
  let fixture: VerificationServer | undefined;
  let browser: Browser | undefined;

  // a server of its own for each test: nothing one leaves reaches the next
  beforeEach(async () => {
    if (!ready) throw new Error("Run pnpm exec vite build before the diagram languages check");
    fixture = await launchVerificationServer({ FAKE_CLAUDE_REPLIES: JSON.stringify([REPLY]) }, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
    const { url } = fixture.info;
    const { bot } = await runControlOmb(["new-bot", "--name", "Nimbus", "--url", url]) as { bot: { id: string; activeTaskId: string } };
    const api = fixtureApi(url, { headers: { origin: url } });
    const terms = await api("GET", "/api/me/terms");
    if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
    // the first run's guide is done: it would cover the conversation
    await api("PUT", "/api/config", completionPatch());
    await api("POST", `/api/bots/${bot.id}/messages`, { threadId: bot.activeTaskId, text: "Show it", singleStream: true });
    await runControlOmb(["wait", "--bot", bot.id, "--task", bot.activeTaskId, "--timeout", "60", "--url", url]);
    browser = await chromium.launch({ executablePath, headless: true });
  }, 180_000);
  afterEach(async () => {
    await browser?.close();
    await fixture?.close();
    browser = undefined;
    fixture = undefined;
  }, 60_000);

  /** The conversation, in a browser of its own set up with `storage`. */
  async function openChat(storage: Record<string, string>, { width, height, scale = 1 }: { width: number; height: number; scale?: number }) {
    const context = await browser!.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
    await context.addInitScript((entries) => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }, storage);
    const page = await context.newPage();
    await page.goto(fixture!.info.url, { waitUntil: "load" });
    return { context, page };
  }

  const settled = async (page: Page) => {
    const block = page.locator("[data-diagram-save]").first();
    await block.waitFor({ timeout: 60_000 });
    await expect.poll(() => page.evaluate(() => document.querySelectorAll("[data-mermaid-fit], [role='log'] [role='alert']").length), { timeout: 30_000 }).toBeGreaterThan(0);
    return page.evaluate(() => ({
      language: document.documentElement.lang.toLowerCase(),
      drawn: document.querySelectorAll("[data-mermaid-fit]").length,
      refused: [...document.querySelectorAll("[role='log'] [role='alert']")].map((node) => node.textContent),
      canExport: !document.querySelector<HTMLButtonElement>("[data-diagram-save]")!.disabled,
    }));
  };

  it.each(localeChoices)("draws in $label", async ({ code }) => {
    const { context, page } = await openChat({ "omb-language": code }, { width: 1280, height: 900 });
    try {
      expect(await settled(page)).toEqual({ language: code, drawn: 1, refused: [], canExport: true });
    } finally {
      await context.close();
    }
  }, 120_000);

  it.skipIf(!outDir)("captures in French", async () => {
    mkdirSync(outDir!, { recursive: true });
    for (const layout of INTERFACE_LAYOUT_IDS) for (const skin of ["daylight", "midnight"]) for (const width of [1440, 390]) {
      const { context, page } = await openChat({ "omb-language": "fr", [INTERFACE_LAYOUT_KEY]: layout, "omb-skin": skin, "omb-skin-mode": skin === "daylight" ? "light" : "dark" }, { width, height: 900, scale: 2 });
      try {
        expect(await settled(page)).toMatchObject({ drawn: 1, refused: [], canExport: true });
        await page.waitForTimeout(1_000);
        await page.screenshot({ path: join(outDir!, `${layout}-${skin}-${width}.png`) });
      } finally {
        await context.close();
      }
    }
  }, 600_000);
});
