#!/usr/bin/env node
/**
 * Before and after captures of every card state the #10167 partial fix
 * names, on the real components with synthetic data, through the gallery
 * scene src/gallery/pinned-all-kinds.html (its cases qfacts, qfailed,
 * qsteps and consent are the fix's; form and the wizard are existing):
 * - facts: the ask_choice question that holds no turn, its facts table and
 *   each option's detail drawn on the pinned card (case qfacts);
 * - failed: a multi-select answer that did not go through, the card keeps
 *   its checked picks beside the failure line (case qfailed&fail=1);
 * - narrow-header: the two-step form whose rows name no chip label, the
 *   step chips read at 390 px (case qsteps);
 * - consent: the meeting's consent request on the pinned card, with its
 *   buttons (case consent);
 * - draft-kept: the routine's checklist form with one pick changed (case
 *   form);
 * - hint-touch: the wizard's keyboard hint under a coarse pointer, the case
 *   the media query hides it in (case qsteps, touch emulated);
 * - review-send: the wizard's review step with its Send button (case qsteps).
 * Light and dark, French and English, at 390 and 1440 px. Headless Chromium
 * only: no window opens. Usage: node scripts/capture/pinned-card-states.mjs --out DIR --tag before|after [--port N]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser)
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "pinned-card-states-10167"));
const tag = arg("--tag") ?? "after";
const port = Number(arg("--port") ?? 5299);
if (port === 5173) throw new Error("port 5173 is never used");
const allSkins = [{ id: "daylight", label: "light" }, { id: "midnight", label: "dark" }];
const allWidths = [{ width: 390, height: 900 }, { width: 1440, height: 960 }];
const only = (name) => arg(name)?.split(",").filter(Boolean);
const pickedStates = only("--states");
const pickedLangs = only("--langs");
const skins = allSkins;
const widths = allWidths.filter((row) => !arg("--probe") || row.width === Number(arg("--probe")));

const states = [
  { key: "facts", query: { case: "qfacts" } },
  { key: "failed", query: { case: "qfailed", fail: "1" }, interact: "failed" },
  { key: "narrow-header", query: { case: "qsteps" } },
  { key: "consent", query: { case: "consent" } },
  { key: "draft-kept", query: { case: "form" }, interact: "draft" },
  { key: "hint-touch", query: { case: "qsteps" }, touch: true },
  { key: "review-send", query: { case: "qsteps" }, interact: "review" },
];

async function waitForServer(url, ms = 120_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ } await new Promise((done) => setTimeout(done, 500)); }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

const base = `http://127.0.0.1:${port}/src/gallery/pinned-all-kinds.html`;

try {
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await waitForServer(base);
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME || process.env.SAGAX_CHROMIUM || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const submitLabel = { fr: "Envoyer la réponse", en: "Submit answer" };
  for (const { width, height } of widths) {
    for (const { id, label } of skins) {
      for (const lang of pickedLangs ?? ["fr", "en"]) {
        for (const state of states.filter((entry) => !pickedStates || pickedStates.includes(entry.key))) {
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, locale: lang === "fr" ? "fr-CA" : "en-CA" });
          page.on("pageerror", (error) => console.error(`page error ${state.key}: ${error.message}`));
          await page.addInitScript(() => { try { localStorage.setItem("sagax.interfaceMode.v1", "advanced"); } catch { /* none */ } });
          if (state.touch) {
            const client = await page.context().newCDPSession(page);
            await client.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
          }
          await page.goto(`${base}?${new URLSearchParams({ ...state.query, lang, skin: id, width: String(width) })}`, { waitUntil: "load" });
          await page.waitForSelector("[data-pinned-body], [data-shot='chat']");
          await page.waitForFunction(() => document.body.innerText.trim().length > 50, undefined, { timeout: 30_000 });
          if (state.interact === "failed") {
            // check the first pick, send it, the store answers with an error
            await page.locator("[data-ask-choice]").first().click();
            await page.locator("[data-sheet-send]", { hasText: submitLabel[lang] }).first().click();
            await page.waitForSelector("[role='alert']");
          } else if (state.interact === "draft") {
            // uncheck the third draft in the checklist row: the pick stays changed
            await page.locator("label", { hasText: lang === "fr" ? "Réponse sur le mode hors ligne" : "Reply about offline mode" }).first().click();
          } else if (state.interact === "review") {
            // answer both steps (a pick moves the wizard on by itself), land on the review
            for (let step = 0; step < 3; step += 1) {
              if (await page.locator("[data-wizard-action='submit']").count()) break;
              await page.locator("[data-ask-choice]").first().click();
              await page.waitForTimeout(400);
            }
            if (!(await page.locator("[data-wizard-action='submit']").count())) {
              await page.locator("[data-wizard-chip='review']").click();
            }
            await page.waitForSelector("[data-wizard-action='submit']");
          }
          if (state.touch) {
            const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
            if (!coarse) throw new Error("touch emulation did not make the pointer coarse");
          }
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(600);
          const file = join(outDir, `${tag}-${state.key}-${width}-${label}-${lang}.png`);
          await page.screenshot({ path: file });
          await page.close();
          console.log(file.slice(outDir.length + 1));
        }
      }
    }
  }
  await browser.close();
  console.log(`screenshots in ${outDir}`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  try { process.kill(-vite.pid, "SIGTERM"); } catch { vite.kill("SIGTERM"); }
}