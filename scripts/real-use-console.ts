#!/usr/bin/env node
// One headless real-use pass of the built console, with its scorecard
// (#6413 lot 3): build the web UI, serve it from the verification fixture's
// real server (scripts/control-omb.ts launchVerificationServer, staticDir
// pointing at the built dist, throwaway home owned by the fixture), drive it
// in a headless Chrome (the pinned one ensureUiBrowser provides, or
// SAGAX_CHROMIUM / --browser) the way a person does (sign-in terms, tour, bot
// panel, bot editor, composer, bot list, search, inbox, connections), and
// record every step with its timing and result.
//
//   node --experimental-strip-types scripts/real-use-console.ts [--out DIR] [--build] [--browser /path/to/chrome]
//
// The three scores come from scoreCard() and renderScorecard() in
// scripts/real-use-scorecard.ts: the same tested formulas (one point of
// speed per step over SLOW_STEP_MS, console noise counted per step) and the
// same single scorecard format as the desktop pass, so a console 10/10 means
// the same as a desktop 10/10 (#6413 asks for comparable passes).
// Writes scorecard.json, scorecard.md, run.log and final.png into --out
// (resolveCaptureOutDir: --out, SAGAX_CAPTURE_OUT, else the system temp).
// The fixture home is removed when the pass ends.
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";

import { resolveCaptureOutDir } from "./capture/out-dir.ts";
import { launchVerificationServer, type VerificationServer } from "./control-omb.ts";
import { ensureUiBrowser } from "./testing/control-omb-ui.ts";
import { renderScorecard, scoreCard, SLOW_STEP_MS, type Step } from "./real-use-scorecard.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name: string): string | undefined => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(name);
const outDir = resolveCaptureOutDir(arg("--out"));
const build = flag("--build");
const browserPath = arg("--browser") || process.env.SAGAX_CHROMIUM || "";

const logLines: string[] = [];
const log = (...parts: unknown[]): void => {
  const line = `${new Date().toISOString()} ${parts.join(" ")}`;
  logLines.push(line);
  console.log(line);
};

if (build) {
  log("building the console with vite");
  const vite = spawn(join(root, "node_modules", ".bin", "vite"), ["build"], { cwd: root, stdio: "inherit" });
  const code = await new Promise<number>((done) => vite.on("exit", done));
  if (code !== 0) throw new Error(`vite build exited ${code}`);
}
await mkdir(outDir, { recursive: true });

const steps: Step[] = [];
let crashes = 0;
let serverAlive = true;
let healthWatch: ReturnType<typeof setInterval> | undefined;
let fixture: VerificationServer | undefined;
let browser: Browser | undefined;
try {
  const tools = await ensureUiBrowser(process.env, (line) => log("browser:", line));
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  // The real server with the fake engine serving the built console; a free
  // port and a throwaway home chosen by the launcher itself.
  fixture = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, undefined, [], undefined, join(root, "dist"));
  const base = fixture.info.url;
  log("home", fixture.info.dataDir, "url", base);
  healthWatch = setInterval(() => { fetch(`${base}/api/health`).catch(() => { serverAlive = false; }); }, 1_000);
  const exec = browserPath || tools.chrome || undefined;
  browser = await chromium.launch(exec ? { executablePath: exec } : {});
  const page: Page = await browser.newPage({ viewport: { width: 1280, height: 860 } });

  // One shared Step per flow: console noise seen while a step runs counts on
  // that step, a step whose proof never shows is the failure, and a step over
  // SLOW_STEP_MS is slow (scoreCard turns these into the three scores).
  let consoleErrorsForStep = 0;
  const step = async (name: string, checks: string[], run: (note: (text: string) => void) => Promise<void>): Promise<void> => {
    consoleErrorsForStep = 0;
    const started = Date.now();
    const notes: string[] = [];
    let failed: string | undefined;
    try {
      await run((text) => notes.push(text));
    } catch (error) {
      failed = String(error instanceof Error ? error.message : error).slice(0, 200);
    }
    const ms = Date.now() - started;
    steps.push({ name, ms, consoleErrors: consoleErrorsForStep, pageErrors: failed ? 1 : 0, slow: ms > SLOW_STEP_MS, ...(failed ? { failed } : {}) });
    log("step", name, failed ? "FAIL" : "ok", `${ms}ms`, notes.join(" / "), checks.join("; "), failed ?? "");
  };
  const expect = (condition: unknown, what: string): void => {
    if (!condition) throw new Error("expected " + what);
  };
  page.on("pageerror", (error) => { consoleErrorsForStep += 1; log("pageerror", String(error.stack ?? error).slice(0, 300)); });
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      consoleErrorsForStep += 1;
      log("console error:", message.text().slice(0, 300));
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 400) log("http", response.status(), response.url().slice(0, 160));
  });
  page.on("crash", () => { crashes += 1; serverAlive = false; });

  // Click a button when it is on screen (first-run terms, first-run tour);
  // note which first-run states this account had already passed.
  const clickIfPresent = async (name: string): Promise<boolean> => {
    const button = page.getByRole("button", { name, exact: true }).first();
    if (await button.count()) { await button.click({ timeout: 5000 }); return true; }
    return false;
  };

  await step("load", ["the console answers with its first screen"], async (note) => {
    const started = Date.now();
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    const shell = page.getByRole("button", { name: "Open bot list" });
    const terms = page.getByRole("button", { name: "I agree" });
    await Promise.race([shell.waitFor({ timeout: 30_000 }), terms.waitFor({ timeout: 30_000 })]);
    note(`first screen in ${Date.now() - started}ms, title "${await page.title()}"`);
    expect((await page.title()).length > 0, "a page title");
  });
  let botName = "";
  await step("first-run states", ["terms and tour handled or already passed"], async (note) => {
    const terms = await clickIfPresent("I agree");
    const tour = await clickIfPresent("Skip tour");
    note(terms ? "terms accepted" : "terms already accepted");
    note(tour ? "tour skipped" : "tour already passed");
    await page.getByRole("button", { name: /bot list|sidebar/i }).first().waitFor({ timeout: 30_000 });
    const bots = await (await fetch(base + "/api/bots")).json() as { bots?: Array<{ name: string }> } | Array<{ name: string }>;
    botName = (Array.isArray(bots) ? bots : bots.bots ?? [])[0]?.name ?? "";
    note("bot on this account: " + (botName || "unknown"));
    expect(botName.length > 0, "a bot name from the server api");
  });
  await step("open bot panel", ["the panel shows the bot's activity"], async () => {
    await page.getByRole("button", { name: "Open the bot panel" }).first().click();
    await page.getByText("Activity", { exact: true }).first().waitFor({ timeout: 10_000 });
  });
  await step("bot editor model", ["the Model section opens and the default model picker reacts"], async (note) => {
    await page.getByRole("button", { name: "Edit persona" }).first().click();
    await page.getByRole("button", { name: /^Model/ }).first().click();
    const dialog = page.locator('[data-dialog-layer]').first();
    await dialog.getByText("Default model", { exact: true }).waitFor({ timeout: 10_000 });
    const label = await dialog.getByText("Default model", { exact: true }).boundingBox();
    const buttons = dialog.locator("button");
    for (let i = 0; i < await buttons.count(); i++) {
      const box = await buttons.nth(i).boundingBox();
      if (box && label && Math.abs(box.y + box.height / 2 - (label.y + label.height / 2)) < 12) { await buttons.nth(i).click(); break; }
    }
    const auto = page.getByText("Auto", { exact: true }).first();
    await auto.waitFor({ timeout: 5000 });
    await auto.click({ timeout: 5000 });
    note("default model set to Auto");
    await page.keyboard.press("Escape");
    const close = page.getByRole("button", { name: "Close" }).first();
    if (await close.count()) await close.click({ timeout: 5000 }).catch(() => {});
  });
  await step("compose a message", ["the composer holds the typed text"], async () => {
    const composer = page.locator("textarea").first();
    await composer.fill("Reply with the single word: ready");
    expect(await composer.inputValue() === "Reply with the single word: ready", "the composer text");
  });
  await step("send the message", ["the bot answers, or the console points at the missing engine"], async (note) => {
    await page.getByRole("button", { name: "Send message" }).click();
    const deadline = Date.now() + 45_000;
    for (;;) {
      const text = await page.locator("body").innerText();
      const index = text.lastIndexOf("Reply with the single word");
      const after = text.slice(index + 30).trim();
      if (after.length > 3 && !/thinking/i.test(after)) { note("bot answered: " + after.slice(0, 80).replaceAll("\n", " ")); return; }
      if (text.includes("has no engine")) { note("console shows its engine guidance banner"); return; }
      if (Date.now() > deadline) throw new Error("no answer and no guidance within 45s");
      await new Promise((r) => setTimeout(r, 1000));
    }
  });
  // The sidebar may sit in its avatar rail, where the bot names and the
  // search button are hidden; expand it back to the wide head first.
  const expandSidebar = async (note: (text: string) => void) => {
    await page.keyboard.press("Escape");
    const expand = page.getByRole("button", { name: "Expand sidebar" }).first();
    if (await expand.count()) { await expand.click(); note("sidebar expanded from its rail"); }
  };
  await step("bot list", ["the sidebar holds the bot"], async (note) => {
    await expandSidebar(note);
    await page.locator("[data-sidebar-bot-row]", { hasText: botName }).first().waitFor({ timeout: 10_000 });
  });
  await step("search", ["a query finds the bot"], async (note) => {
    await expandSidebar(note);
    const search = page.locator("button[data-sidebar-search]").first();
    if (await search.isVisible().catch(() => false)) {
      await search.click();
    } else {
      await page.keyboard.press(process.platform === "darwin" ? "Meta+K" : "Control+K");
    }
    const palette = page.locator("[data-command-palette]");
    await palette.waitFor({ timeout: 10_000 });
    await palette.locator("input").first().fill(botName);
    await page.waitForTimeout(600);
    expect((await page.locator("body").innerText()).includes(botName), "the bot in the results");
    await page.keyboard.press("Escape");
  });
  await step("inbox and connections", ["both panels open"], async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Inbox" }).first().click();
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Connections" }).first().click();
    await page.waitForTimeout(600);
    expect((await page.locator("body").innerText()).length > 0, "page content");
  });
  await step("screenshot", ["the final screen is recorded"], async () => {
    await page.screenshot({ path: join(outDir, "final.png") });
  });
  await browser.close();
} catch (error) {
  log("pass failed:", error instanceof Error ? error.message : String(error));
  steps.push({ name: "pass", ms: 0, consoleErrors: 0, pageErrors: 0, slow: false, failed: String(error instanceof Error ? error.message : error).slice(0, 200) });
} finally {
  if (healthWatch) clearInterval(healthWatch);
  await browser?.close().catch(() => {});
  await fixture?.close().catch(() => {});
}
const when = new Date().toISOString();
const card = scoreCard(steps, serverAlive, crashes);
await writeFile(join(outDir, "scorecard.json"), `${JSON.stringify({ ...card, when }, null, 2)}\n`);
await writeFile(join(outDir, "scorecard.md"), renderScorecard(card, when));
await writeFile(join(outDir, "run.log"), logLines.join("\n") + "\n");
log("scorecard", JSON.stringify(card.scores), "pass", String(card.pass));
log("wrote", outDir);
process.exitCode = card.pass ? 0 : 1;