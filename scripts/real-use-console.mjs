#!/usr/bin/env node
// One headless real-use pass of the built console with its scorecard (#6413
// lot 3): build the web UI, serve it from the real server in a throwaway
// home, drive it in a headless browser the way a person does (sign-in terms,
// tour, bot panel, bot editor, composer, bot list, search, inbox,
// connections), and record every step with its timing and result.
//
//   node scripts/real-use-console.mjs [--port N] [--out DIR] [--build]
//     [--browser /path/to/chrome] [--keep-home]
//
// The server is spawned as a child and stopped by its own pid when the pass
// ends. The browser is headless; SAGAX_CHROMIUM or --browser points at a
// Chrome binary when the bundled Playwright download is not installed.
// Writes scorecard.json, scorecard.md, run.log and final.png into --out.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const flag = (name) => process.argv.includes(name);
const outDir = resolve(arg("--out", join(root, "artifacts", "real-use", "console", new Date().toISOString().slice(0, 10).replaceAll("-", ""))));
const build = flag("--build");
const keepHome = flag("--keep-home");
const browserPath = arg("--browser", process.env.SAGAX_CHROMIUM ?? "");

const logLines = [];
const log = (...parts) => {
  const line = `${new Date().toISOString()} ${parts.join(" ")}`;
  logLines.push(line);
  console.log(line);
};

async function freePort() {
  if (arg("--port", "")) return Number(arg("--port"));
  const server = createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const home = await mkdtemp(join(tmpdir(), "sagax-real-use-"));
log("home", home, "port", String(PORT));

if (build) {
  log("building the console with vite");
  const vite = spawn(join(root, "node_modules", ".bin", "vite"), ["build"], { cwd: root, stdio: "inherit" });
  const code = await new Promise((done) => vite.on("exit", done));
  if (code !== 0) throw new Error(`vite build exited ${code}`);
}

const server = spawn(process.execPath, [join(root, "server", "index.ts")], {
  cwd: root,
  env: {
    ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
    HOME: home, USERPROFILE: home,
    SAGAX_DEV_TRUST_LOCAL_BROWSER: "1",
    SAGAX_STATIC_DIR: join(root, "dist"),
    SAGAX_PORT: String(PORT),
    SAGAX_WEBHOOK_PORT: String(PORT + 1),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout?.on("data", (c) => { serverLog += c; });
server.stderr?.on("data", (c) => { serverLog += c; });

const stopServer = () => { try { server.kill("SIGTERM"); } catch { /* already gone */ } };
process.on("exit", stopServer);

try {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try { const res = await fetch(BASE + "/"); if (res.ok) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`server did not come up:\n${serverLog.slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  log("server up");

  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  const browser = await chromium.launch(browserPath ? { executablePath: browserPath } : {});
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const jsErrors = [];
  const httpErrors = [];
  page.on("pageerror", (error) => jsErrors.push(String(error.stack ?? error).slice(0, 300)));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      jsErrors.push("console error: " + message.text().slice(0, 300));
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 400) httpErrors.push(`http ${response.status()} ${response.url().slice(0, 160)}`);
  });

  const steps = [];
  const step = async (name, checks, run) => {
    const started = Date.now();
    const notes = [];
    let ok = true;
    try {
      await run((text) => notes.push(text), checks);
    } catch (error) {
      ok = false;
      notes.push("failed: " + String(error.message ?? error).slice(0, 200));
    }
    const ms = Date.now() - started;
    steps.push({ name, ok, ms, notes });
    log("step", name, ok ? "ok" : "FAIL", `${ms}ms`, notes.join(" / "));
    return { ok, ms, notes };
  };
  const expect = (condition, what) => {
    if (!condition) throw new Error("expected " + what);
  };
  // Click a button when it is on screen (first-run terms, first-run tour);
  // note which first-run states this account had already passed.
  const clickIfPresent = async (name) => {
    const button = page.getByRole("button", { name, exact: true }).first();
    if (await button.count()) { await button.click({ timeout: 5000 }); return true; }
    return false;
  };

  await step("load", ["the console answers with its first screen"], async (note) => {
    const started = Date.now();
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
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
    const bots = await (await fetch(BASE + "/api/bots")).json();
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
      if (box && Math.abs(box.y + box.height / 2 - (label.y + label.height / 2)) < 12) { await buttons.nth(i).click(); break; }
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
  const expandSidebar = async (note) => {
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
  await page.screenshot({ path: join(outDir, "final.png") });
  await browser.close();

  const failed = steps.filter((s) => !s.ok).length;
  const loadMs = steps.find((s) => s.name === "load")?.ms ?? 0;
  const slowSteps = steps.filter((s) => s.ms > 8000).length;
  const stability = Math.max(0, 10 - 2 * jsErrors.length - failed);
  const speed = Math.max(0, 10 - (loadMs > 8000 ? 2 : 0) - slowSteps - (steps.find((s) => s.name === "send the message" && !s.ok) ? 2 : 0));
  const quality = Math.round((10 * (steps.length - failed)) / steps.length);
  const scorecard = {
    run: new Date().toISOString(),
    console: "built web console served by the real server",
    steps,
    jsErrors,
    httpErrors,
    score: { stability, speed, quality },
  };
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, "scorecard.json"), JSON.stringify(scorecard, null, 2) + "\n");
  await writeFile(join(outDir, "run.log"), logLines.join("\n") + "\n");
  const table = [
    `# Console real-use scorecard (${scorecard.run})`,
    "",
    `Headless pass of the built console against the real server: ${steps.length} steps, ${failed} failed, ${jsErrors.length} js errors, ${httpErrors.length} http errors.`,
    "",
    ...(httpErrors.length ? ["Http observations:", ...httpErrors.map((h) => "- " + h), ""] : []),
    "",
    "| Step | Result | ms | Notes |",
    "| --- | --- | --- | --- |",
    ...steps.map((s) => `| ${s.name} | ${s.ok ? "ok" : "FAIL"} | ${s.ms} | ${s.notes.join(" / ") || "-"} |`),
    "",
    `**Stability ${stability}/10 · Speed ${speed}/10 · Quality ${quality}/10**`,
    "",
  ];
  await writeFile(join(outDir, "scorecard.md"), table.join("\n"));
  log("scorecard", JSON.stringify(scorecard.score), "steps", String(steps.length), "failed", String(failed), "js errors", String(jsErrors.length), "http errors", String(httpErrors.length));
  log("wrote", outDir);
} finally {
  stopServer();
  if (!keepHome) await rm(home, { recursive: true, force: true }).catch(() => {});
}