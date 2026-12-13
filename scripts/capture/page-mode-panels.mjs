#!/usr/bin/env node
/**
 * Headless captures of every side surface a mode of an open page shows
 * (comments, annotations, versions, the editor, the design systems, the
 * Share popover), with its empty, loading and error states, light and dark,
 * English and French (gallery src/gallery/page-viewer.html).
 *
 *   node scripts/capture/page-mode-panels.mjs [--out DIR] [--port N] [--only state,state] [--lang en,fr]
 *
 * Chrome only, no visible window. Writes notes.json beside the PNGs.
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const outDir = resolve(arg("--out", join(here, "proof", "page-mode-panels")));
const port = Number(arg("--port", "5393"));
const only = arg("--only", "").split(",").filter(Boolean);
const langs = arg("--lang", "en,fr").split(",").filter(Boolean);

async function waitForServer(url, ms = 120_000) {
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

/** state: the mode's menu row, the gallery's query, and what to do once the surface is there. */
const STATES = [
  { name: "comments", row: "comments", query: "" },
  { name: "comments-empty", row: "comments", query: "&empty=1" },
  { name: "comments-loading", row: "comments", query: "&load=slow" },
  { name: "comments-error", row: "comments", query: "&load=fail" },
  { name: "annotate-empty", row: "annotate", query: "" },
  { name: "annotate-notes", row: "annotate", query: "", notes: true },
  { name: "versions", row: "versions", query: "&rich=1" },
  { name: "edit", row: "edit", query: "" },
  { name: "edit-loading", row: "edit", query: "&load=slow" },
  { name: "edit-error", row: "edit", query: "&load=fail" },
  { name: "design", row: "design-system", query: "" },
  { name: "design-loading", row: "design-system", query: "&load=slow" },
  { name: "design-error", row: "design-system", query: "&load=fail" },
  { name: "share", row: "share", query: "" },
  { name: "comments-narrow", row: "comments", query: "", width: 860 },
];

const vite = spawn(
  process.execPath,
  [join(here, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: here, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } },
);
let browser;
const notes = [];
try {
  const origin = `http://127.0.0.1:${port}`;
  const gallery = `${origin}/src/gallery/page-viewer.html`;
  await waitForServer(gallery);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({
    headless: true,
    ...(process.env.SAGAX_CHROMIUM ? { executablePath: process.env.SAGAX_CHROMIUM } : { channel: "chrome" }),
  });
  for (const lang of langs) {
    for (const [scheme, skin] of [["light", "daylight"], ["dark", "pulsatrix"]]) {
      for (const state of STATES) {
        if (only.length && !only.includes(state.name)) continue;
        const page = await browser.newPage({ viewport: { width: state.width ?? 1280, height: 844 }, deviceScaleFactor: 2 });
        page.setDefaultTimeout(60_000);
        await page.goto(`${gallery}?skin=${skin}&lang=${lang}&kind=design${state.query}`, { waitUntil: "networkidle", timeout: 120_000 });
        await page.waitForSelector("[data-page-viewer-frame]");
        await page.click("[data-page-more]");
        await page.waitForSelector("[role=menu]");
        await page.click(`[role=menu] [data-page-${state.row}]`);
        await page.waitForSelector(state.row === "share" ? "[data-page-share-popover], [role=dialog]" : "[data-page-side]");
        if (state.notes) {
          // two notes, as a person would leave them: a click on a line of the page each
          const inner = page.frameLocator("[data-page-viewer-frame]").frameLocator("iframe");
          await inner.locator("h1").click();
          await inner.locator("h2").first().click();
          await page.waitForSelector('[data-page-annotation="2"]');
          await page.fill('[data-page-annotation="1"] textarea', lang === "fr" ? "Mettre le mois dans le titre." : "Put the month in the title.");
          await page.locator("[data-page-side]").evaluate((side) => side.querySelector("textarea")?.blur());
        }
        // the pointer rests over the page, so no row of the panel is drawn hovered
        await page.mouse.move(360, 760);
        await page.waitForTimeout(450);
        const file = `${state.name}-${lang}-${scheme}.png`;
        await page.screenshot({ path: join(outDir, file) });
        notes.push({
          file,
          lang,
          scheme,
          state: state.name,
          ...(await page.evaluate(() => {
            const side = document.querySelector("[data-page-side]");
            return {
              panel: side?.getAttribute("data-page-side") ?? "",
              width: side ? Math.round(side.getBoundingClientRect().width) : 0,
              heading: side?.querySelector("h2, h3")?.textContent ?? "",
              buttons: side ? [...side.querySelectorAll("button")].map((button) => button.getAttribute("aria-label") || button.textContent || "").filter(Boolean) : [],
            };
          })),
        });
        await page.close();
      }
    }
  }
  await writeFile(join(outDir, "notes.json"), `${JSON.stringify(notes, null, 2)}\n`);
  console.log(`wrote ${notes.length} captures`);
} finally {
  await browser?.close().catch(() => {});
  vite.kill("SIGTERM");
}
