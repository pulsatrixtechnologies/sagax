#!/usr/bin/env node
// One headless real-use pass of the desktop app, with a scorecard.
//
//   node --experimental-strip-types scripts/real-use-scorecard.ts [--out DIR]
//
// It starts the disposable verification fixture (the real server with the
// fake engine and a throwaway data directory), mounts the full app in a
// headless browser and drives the main flows, each one timed: load, open
// Routines, open App settings, send a message and wait for the reply, a
// screenshot as evidence. A step whose proof never shows fails the pass; a
// server that stops mid-pass counts as a crash. The run writes one scorecard
// artifact into its output directory (scorecard.json and scorecard.md) with
// the three scores: stability, speed and quality.
//
// Nothing here touches the person's data: the fixture owns a temporary home.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { launchVerificationServer, type VerificationServer } from "./control-omb.ts";
import { mountPreview, fixtureApi, type MountedPreview } from "./testing/preview-fixture.ts";
import { agentBrowser, ensureUiBrowser, runControlOmbUi, sessionEnv, waitNetworkIdle } from "./testing/control-omb-ui.ts";
import { closeBrowserSession } from "../server/browser/browser-engine.ts";
import { resolveCaptureOutDir } from "./capture/out-dir.ts";

/** A step over this is slow: one point of speed per slow step. Shared with
 * every real-use pass so the three scores mean the same on every surface. */
export const SLOW_STEP_MS = 3_000;
/** Text that only a dead page shows. */
const CRASH_MARKERS = ["Aw, Snap", "he is gone", "This page has crashed", "crashed"];

export interface Step { name: string; ms: number; consoleErrors: number; pageErrors: number; slow: boolean; failed?: string }
export interface Scorecard {
  pass: boolean;
  serverAlive: boolean;
  crashes: number;
  failedSteps: number;
  consoleErrors: number;
  slowSteps: number;
  totalMs: number;
  scores: { stability: number; speed: number; quality: number };
  steps: Step[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The three scores and the counts they come from. Exported for the test. */
export function scoreCard(steps: Step[], serverAlive: boolean, crashes: number): Scorecard {
  const failed = steps.filter((step) => step.failed).length;
  const errors = steps.reduce((sum, step) => sum + step.consoleErrors + step.pageErrors, 0);
  const totalMs = steps.reduce((sum, step) => sum + step.ms, 0);
  const slow = steps.filter((step) => step.slow).length;
  // Stability: the pass ran to the end on a live server, with no crash and
  // no failed step. Console errors alone do not sink it: they show in quality.
  // A server that died mid-pass costs points even where no step noticed.
  const stability = serverAlive && crashes === 0 && failed === 0 ? 10 : Math.max(0, 10 - crashes * 5 - failed * 2 - (serverAlive ? 0 : 5));
  // Speed: full marks while every step is under SLOW_STEP_MS, then one point
  // per slow step.
  const speed = Math.max(0, 10 - slow);
  // Quality: every flow answered what it asked for, without console noise.
  const quality = Math.max(0, 10 - failed * 2 - errors - slow);
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    pass: serverAlive && crashes === 0 && failed === 0,
    serverAlive, crashes, failedSteps: failed, consoleErrors: errors, slowSteps: slow, totalMs,
    scores: { stability: round(stability), speed: round(speed), quality: round(quality) },
    steps,
  };
}

/** The scorecard as markdown: the three scores, the counts, one row per step. */
export function renderScorecard(card: Scorecard, when: string): string {
  return [
    "# Real-use pass scorecard",
    "",
    `Run: ${when}`,
    "",
    "| Angle | Score |",
    "| --- | --- |",
    `| Stability | ${card.scores.stability}/10 |`,
    `| Speed | ${card.scores.speed}/10 |`,
    `| Quality | ${card.scores.quality}/10 |`,
    "",
    `Pass: ${card.pass ? "yes" : "no"} · server alive: ${card.serverAlive} · crashes: ${card.crashes} · failed steps: ${card.failedSteps} · console errors: ${card.consoleErrors} · slow steps: ${card.slowSteps} · total: ${Math.round(card.totalMs)} ms`,
    "",
    "| Step | ms | console errors | page errors | result |",
    "| --- | --- | --- | --- | --- |",
    ...card.steps.map((step) => `| ${step.name} | ${Math.round(step.ms)} | ${step.consoleErrors} | ${step.pageErrors} | ${step.failed ?? "ok"} |`),
    "",
  ].join("\n");
}

interface Runner {
  js: (code: string) => Promise<unknown>;
  ui: (verb: string, ...args: string[]) => Promise<Record<string, any>>;
}

/** One timed step: run `run`, recording its duration and any console errors
 * the page logged while it ran. */
async function timed(runner: Runner, name: string, run: () => Promise<void>): Promise<Step> {
  let failed: string | undefined;
  let consoleErrors = 0;
  const started = Date.now();
  try {
    await run();
  } catch (error) {
    let reason = (error instanceof Error ? error.message : String(error)).slice(0, 200);
    // Where the page stood when the step gave up: the card says what the
    // person would have seen, not just what the driver reported.
    try {
      const text = String(await runner.js(`(document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').slice(0, 240)`));
      reason += ` | page: ${text}`;
    } catch { /* the session may be gone */ }
    failed = reason.replace(/\|/g, "/").slice(0, 460);
  }
  // The console tally covers what this step did; a line older than the step
  // is counted by the step that first saw it.
  try {
    const log = String(JSON.stringify(await runner.ui("console")));
    consoleErrors = (log.match(/"level":"error"/g) ?? log.match(/"error"/g) ?? []).length;
  } catch { /* the session may be gone: the crash watch sees that */ }
  const ms = Date.now() - started;
  return { name, ms, consoleErrors, pageErrors: failed ? 1 : 0, slow: ms > SLOW_STEP_MS, ...(failed ? { failed } : {}) };
}

async function main(): Promise<void> {
  const arg = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
  const outDir = resolveCaptureOutDir(arg("--out"));
  const note = (line: string) => process.stderr.write(`real-use: ${line}\n`);
  let fixture: VerificationServer | undefined;
  let preview: MountedPreview | undefined;
  let env: NodeJS.ProcessEnv | undefined;
  let binary: string | undefined;
  const steps: Step[] = [];
  let crashes = 0;
  let serverAlive = true;
  let healthWatch: ReturnType<typeof setInterval> | undefined;
  try {
    const tools = await ensureUiBrowser(process.env, note);
    binary = tools.binary;
    // The ui verbs (run in-process below) build their own environment from
    // the handle: the whole pass uses that same session home so the daemon
    // socket stays where both look for it.
    // Short: the browser daemon's socket path has a hard length budget.
    const session = `omb-use-${process.pid}`;
    fixture = await launchVerificationServer(process.env);
    const sessionHome = `/tmp/sagax-use-${process.pid}`;
    mkdirSync(sessionHome, { recursive: true });
    env = sessionEnv({ home: sessionHome, session, chrome: tools.chrome }, process.env);
    const url = fixture.info.url;
    const api = fixtureApi(url);
    await api("PATCH", "/api/config", { language: "en" });
    const terms = await api("GET", "/api/me/terms") as { current?: string };
    if (terms.current) await api("POST", "/api/me/terms", { version: terms.current });
    // The fixture seeds one starter bot; the pass drives it by name.
    const bots = await api("GET", "/api/bots") as { bots: Array<{ id: string; name: string }> };
    const bot = bots.bots.find((entry) => !/system/i.test(entry.name));
    if (!bot) throw new Error("the fixture server did not seed a bot");
    preview = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__threads.html", title: "Real-use pass", logLevel: "error" });
    // The ui verbs read a handle file: the same handle shape ui launch writes.
    writeFileSync(join(fixture!.info.dataDir, "handle.json"), JSON.stringify({
      url, previewUrl: preview!.previewUrl, session, binary, home: sessionHome, botId: bot.id, logPath: fixture!.info.logPath, chrome: tools.chrome,
    }), { mode: 0o600 });

    const runner: Runner = {
      js: async (code) => (await agentBrowser(binary!, env!, ["eval", code], 30_000)).result,
      // The same ui verbs the CLI exposes, in-process. They build the
      // session environment from the handle themselves.
      ui: (verb, ...args) => runControlOmbUi([verb, "--ui", join(fixture!.info.dataDir, "handle.json"), ...args]) as Promise<Record<string, any>>,
    };
    const clickJs = (code: string) => runner.js(code).then((ok) => { if (ok !== true) throw new Error("click target not found"); });
    // The element appears when React renders it, not when the previous
    // command returned: a click target is polled briefly, the way every UI
    // driver waits implicitly.
    const clickJsWait = async (code: string, what: string, timeout = 8_000) => {
      const deadline = Date.now() + timeout;
      for (;;) {
        if ((await runner.js(code)) === true) return;
        if (Date.now() > deadline) throw new Error(`${what}: not shown within ${timeout} ms`);
        await sleep(200);
      }
    };
    // The foot's profile pill is the one always-present way into the account
    // menu (My profile, Settings, ...).
    const openAccountMenu = () => clickJsWait(`(() => { const pill = document.querySelector('[data-sidebar-account-pill]'); if (!pill) return false; pill.click(); return true; })()`, "the account pill");
    // Back to the conversation from wherever a step left the page: the bot's
    // own row in the sidebar always leads there.
    const backToChat = async () => {
      await clickJsWait(`(() => { const row = [...document.querySelectorAll('button, [role="button"]')].find((el) => /What should we start with/.test(el.textContent || '')); if (!row) return false; row.click(); return true; })()`, "the bot row");
      await sleep(300);
    };
    const waitJs = async (code: string, what: string, timeout = 20_000) => {
      const deadline = Date.now() + timeout;
      for (;;) {
        if ((await runner.js(code)) === true) return;
        if (Date.now() > deadline) throw new Error(`${what}: not shown within ${timeout} ms`);
        await sleep(200);
      }
    };
    // A crash watch reads the page through the session between steps; a dead
    // session or a stopped server ends the pass as a crash.
    const watch = async () => {
      if (!serverAlive) { crashes += 1; return; }
      try {
        const text = String(await runner.js(`(document.body ? document.body.innerText : '').slice(0, 200000)`));
        if (CRASH_MARKERS.some((marker) => text.includes(marker))) { crashes += 1; serverAlive = false; }
      } catch { crashes += 1; serverAlive = false; }
    };
    healthWatch = setInterval(() => { fetch(`${url}/api/health`).catch(() => { serverAlive = false; }); }, 1_000);

    steps.push(await timed(runner, "load", async () => {
      await agentBrowser(binary!, env!, ["open", preview!.previewUrl], 120_000);
      await waitNetworkIdle((args, ms) => agentBrowser(binary!, env!, args, ms), 60_000);
      // The account card can sit over the app on a fresh profile; accept it
      // the way any person does.
      await clickJs(`(() => { const b = [...document.querySelectorAll('button')].find((el) => /I agree/i.test(el.textContent || '')); if (b) b.click(); return true; })()`);
      await waitJs(`!!document.querySelector('main [data-bot-header-pill]')`, "the app shell");
    }));
    await watch();
    // The account menu leads to the profile, and the profile's Routines tab
    // is the routines view a person reaches from there.
    steps.push(await timed(runner, "open-routines", async () => {
      await openAccountMenu();
      await runner.ui("click", "--name", "My profile");
      await waitJs(`[...document.querySelectorAll('[role="tab"]')].some((el) => /Routines/.test(el.textContent || ''))`, "My profile");
      await clickJsWait(`(() => { const tab = [...document.querySelectorAll('[role="tab"]')].find((el) => (el.textContent || '').trim() === 'Routines'); if (!tab) return false; tab.click(); return true; })()`, "the Routines tab");
      await waitJs(`[...document.querySelectorAll('button')].some((el) => /New routine/.test(el.textContent || ''))`, "the Routines view");
      await backToChat();
    }));
    await watch();
    steps.push(await timed(runner, "open-app-settings", async () => {
      await openAccountMenu();
      await runner.ui("click", "--name", "Settings");
      await waitJs(`!!document.querySelector('[data-settings-page-header]')`, "the Settings page");
      await runner.ui("press", "--keys", "Escape");
      // Escape closes the settings modal; the Close button is the way a
      // person retries when it does not.
      const closed = `!document.querySelector('[data-settings-page-header]')`;
      try {
        await waitJs(closed, "the Settings page closing", 5_000);
      } catch {
        await clickJs(`(() => { const b = [...document.querySelectorAll('button')].find((el) => el.getAttribute('aria-label') === 'Close'); if (!b) return false; b.click(); return true; })()`);
        await waitJs(closed, "the Settings page closing", 5_000);
      }
    }));
    await watch();
    steps.push(await timed(runner, "send-message-and-wait", async () => {
      await backToChat();
      await runner.ui("type", "--name", `Message ${bot.name}`, "--text", "Hello from the real-use pass");
      await runner.ui("press", "--keys", "Enter");
      const settled = await runner.ui("wait-settle", "--timeout", "90");
      if (settled.ok !== true) throw new Error(`the reply never settled: ${settled.error ?? settled.status ?? "unknown"}`);
      await waitJs(`document.body.innerText.includes('Hello from the real-use pass')`, "the sent message in the transcript");
    }));
    await watch();
    steps.push(await timed(runner, "screenshot", async () => {
      await runner.ui("screenshot", "--out", join(outDir, "final.png"));
    }));
    await watch();
  } catch (error) {
    note(`pass failed: ${error instanceof Error ? error.message : String(error)}`);
    // The failure is recorded as a failed step so the card says why.
    steps.push({ name: "pass", ms: 0, consoleErrors: 0, pageErrors: 0, slow: false, failed: (error instanceof Error ? error.message : String(error)).slice(0, 200) });
  } finally {
    if (healthWatch) clearInterval(healthWatch);
    if (binary && env) {
      if (!await closeBrowserSession(binary, env)) {
        await agentBrowser(binary, env, ["close"], 15_000).catch(() => {});
      }
    }
    await preview?.close();
    await fixture?.close();
  }
  const card = scoreCard(steps, serverAlive, crashes);
  const when = new Date().toISOString();
  writeFileSync(join(outDir, "scorecard.json"), `${JSON.stringify({ ...card, when }, null, 2)}\n`);
  writeFileSync(join(outDir, "scorecard.md"), renderScorecard(card, when));
  note(`scorecard written to ${outDir}`);
  process.stdout.write(`${JSON.stringify({ ok: card.pass, scores: card.scores, out: outDir }, null, 2)}\n`);
  process.exitCode = card.pass ? 0 : 1;
}

// Executable when run directly, inert when imported by its test.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main();
