#!/usr/bin/env node
/**
 * Every capture of the README (docs/readme/), in one command, from the real
 * renderer on an invented fixture: the full app on the README fixture
 * (scripts/readme-shots-fixture.ts: fake engines, a disposable home, invented
 * person, bots and messages, never ~/.sagax), a few gallery pages (src/gallery)
 * for surfaces the fixture cannot reach without a key or an account, short
 * animated captures for what moves, and the iPhone (portrait) and iPad
 * (landscape) captures from the simulators, paired with the same fixture.
 *
 * One appearance everywhere (README_SETUP): Studio theme, its first
 * colour, the bot's colour as accent, tool calls off, a comfortable sidebar
 * with people apart and no suggestions, All history, permissions, sidebar
 * logo or routines badge, HD mascots off; the bots wear the owl and the
 * shapes. Each shot is taken twice, Studio dark (`<name>.<ext>`, the
 * README's default) then Studio light (`<name>-light.<ext>`, shown to a
 * reader whose GitHub is light). Desktop shots are 1440x900 at 2x; clips are
 * frames of the same page, written as animated WebP. The clips the README
 * shows in half a column are filmed in a narrower window (HALF) so their text
 * stays readable there, and a pointer drawn in the page shows where each
 * click lands (drawPointer, pointerHand).
 *
 * Headless Chromium only: no window opens. The simulators run headless too
 * (simctl), each one created for this run and deleted after it.
 *
 * Usage: node scripts/capture/readme-shots.mjs [--out DIR] [--only a,b,c]
 *          [--skip a,b] [--theme dark,light] [--fixture-log FILE]
 *          [--gallery-port N] [--no-ios]
 *   --only / --skip: shot names (SHOTS below).
 *   --theme: the Studio variants to take (default both).
 *   --fixture-log: reuse a fixture already running (the JSON line it printed).
 *   --no-ios: the desktop captures only (no simulator, no Xcode build).
 *   SAGAX_README_UI_PORT=<port> pins the fixture's UI to one port, and
 *   SAGAX_VERIFY_PORT_FROM=<port> its server to a block of 20 ports.
 *   SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser.
 * Then: scripts/optimize-readme-shots.sh squeezes the PNGs. `pnpm readme:shots`
 * runs both; `pnpm check:readme` fails when the README cites a missing file.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DESKTOP_APPEARANCE_KEYS } from "../../shared/desktop-appearance.ts";
import { settingSpec } from "../../shared/settings-actions.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "readme"));
const only = arg("--only")?.split(",").map((s) => s.trim()).filter(Boolean);
const skip = new Set(arg("--skip")?.split(",").map((s) => s.trim()).filter(Boolean) ?? []);
const withIos = !process.argv.includes("--no-ios") && process.platform === "darwin";
const galleryPort = Number(arg("--gallery-port") ?? 5198);
/** Studio dark is the README's default file; Studio light is its `-light` twin. */
const THEMES = Object.freeze({
  dark: { suffix: "", skin: "midnight", scheme: "dark" },
  light: { suffix: "-light", skin: "daylight", scheme: "light" },
});
const themes = (arg("--theme") ?? "dark,light").split(",").map((s) => s.trim()).filter((name) => THEMES[name]);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
// the installed Chrome, headless (WebGL mascots draw in it); SAGAX_VERIFY_BROWSER_CHROME names another
const launchOptions = { headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) };

function appearancePreference(name) {
  const preference = settingSpec(`appearance.${name}`)?.read?.().preference;
  if (!preference) throw new Error(`Missing appearance preference: ${name}`);
  return preference;
}

const skinPreference = appearancePreference("skin");
const skinModePreference = appearancePreference("mode");

/** The README appearance (issue #4358), with the skin set for each theme. */
const README_SETUP = Object.freeze({
  [appearancePreference("botAccent")]: "1",
  [appearancePreference("sidebarDensity")]: "comfortable",
  [appearancePreference("sidebarPeopleApart")]: "on",
  [appearancePreference("showSuggestions")]: "0",
  [appearancePreference("showAllHistory")]: "0",
  [appearancePreference("showPermissions")]: "0",
  [appearancePreference("sidebarLogo")]: "0",
  [appearancePreference("routinesBadge")]: "0",
  [appearancePreference("hdMascots")]: "off",
});
/** Studio's own colour (the first swatch): no tint, depth or texture override. */
const skinOverrides = ["tint", "depth", "texture"].map((name) => `${skinPreference}-${name}`);
const README_CLEARED = DESKTOP_APPEARANCE_KEYS.filter((key) => skinOverrides.includes(key));

/**
 * Every capture, in the order it is taken. `late`: a surface other changes
 * are still moving (providers, the routine page); taken last so a rebase
 * right before them is enough. The approval clip answers the card the other
 * shots show, so it runs at the very end.
 */
const SHOTS = [
  { name: "chat", kind: "app" },
  { name: "computer", kind: "app" },
  { name: "voice", kind: "app" },
  { name: "page", kind: "gallery" },
  { name: "library", kind: "gallery" },
  { name: "vault-card", kind: "gallery" },
  { name: "purchase-card", kind: "gallery" },
  { name: "ios-iphone-home", kind: "ios" },
  { name: "ios-iphone-chat", kind: "ios" },
  { name: "ios-ipad-chat", kind: "ios" },
  { name: "ios-ipad-panel", kind: "ios" },
  { name: "hero", kind: "clip" },
  { name: "send-message", kind: "clip" },
  { name: "model-menu", kind: "clip" },
  { name: "mascot", kind: "clip" },
  { name: "bot-page", kind: "clip" },
  { name: "automations", kind: "clip" },
  { name: "memory", kind: "clip" },
  { name: "connect-apps", kind: "clip" },
  { name: "group", kind: "clip" },
  { name: "providers", kind: "app", late: true },
  { name: "routine-run", kind: "clip", late: true },
  { name: "card-answer", kind: "clip", late: true },
];
const wants = (name) => (!only || only.includes(name)) && !skip.has(name);

async function waitForServer(url, ms = 120_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await sleep(500);
  }
  throw new Error(`no server at ${url}`);
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stopPid(pid, ms = 30_000) {
  if (!pid || !alive(pid)) return;
  try { process.kill(pid, "SIGTERM"); } catch { return; }
  for (const start = Date.now(); Date.now() - start < ms && alive(pid);) await sleep(250);
  if (alive(pid)) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
}

/** The fixture: started here, or one already running (--fixture-log). */
async function fixtureInfo() {
  const logPath = arg("--fixture-log");
  if (logPath) {
    const line = (await readFile(logPath, "utf8")).match(/\{"appUrl".*\}/);
    if (!line) throw new Error(`no fixture JSON in ${logPath}`);
    return { info: JSON.parse(line[0]), stop: async () => {} };
  }
  const child = spawn(process.execPath, ["--experimental-strip-types", join(root, "scripts", "readme-shots-fixture.ts")], { cwd: root, env: { ...process.env, TZ: "UTC" }, stdio: ["ignore", "pipe", "pipe"] });
  let buffer = "";
  const info = await new Promise((resolveInfo, reject) => {
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const line = buffer.match(/\{"appUrl".*\}/);
      if (line) resolveInfo(JSON.parse(line[0]));
    });
    child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    child.on("exit", (code) => reject(new Error(`fixture exited (${code}) before it was ready`)));
  });
  // the fixture closes its server on SIGTERM; the server is stopped by its
  // own pid too, so a fixture that dies first never leaves it running
  return { info, stop: async () => { await stopPid(child.pid); await stopPid(info.serverPid); } };
}

/**
 * The pointer of a clip (D-20261220-138): a headless page draws none, so the
 * page draws an arrow where the mouse is, above everything and never in the
 * way of a click. Dark with a light edge, it reads on both Studio themes.
 */
function drawPointer() {
  const draw = () => {
    if (document.getElementById("readme-pointer")) return;
    const el = document.createElement("div");
    el.id = "readme-pointer";
    el.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:22px;height:22px;transform:translate(-100px,-100px);will-change:transform";
    el.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2 L3 17.5 L7.3 13.6 L10.2 20 L13 18.8 L10.2 12.5 L16 12.5 Z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(el);
    window.addEventListener("mousemove", (event) => { el.style.transform = `translate(${event.clientX - 3}px,${event.clientY - 2}px)`; }, true);
  };
  if (document.documentElement) draw();
  document.addEventListener("DOMContentLoaded", draw);
}

/**
 * The hand of a clip: it knows where the pointer is, so each move starts
 * there and takes the time a hand takes (eased, a frame or more on the way).
 * `tap` goes to the middle of a target (or a point of it, as fractions of
 * its box), rests a breath, then clicks: the click lands where the arrow is.
 */
function pointerHand(page) {
  const at = { x: 0, y: 0 };
  const jump = async (x, y) => { at.x = x; at.y = y; await page.mouse.move(x, y); };
  const glide = async (x, y, ms = 300) => {
    const from = { ...at };
    const steps = Math.max(2, Math.round(ms / 30));
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const eased = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      await page.mouse.move(from.x + (x - from.x) * eased, from.y + (y - from.y) * eased);
      await sleep(18);
    }
    at.x = x; at.y = y;
  };
  const middle = async (target, where = {}) => {
    await target.waitFor({ state: "visible", timeout: 30_000 });
    const box = await target.boundingBox();
    if (!box) throw new Error("the pointer's target has no box");
    return { x: box.x + box.width * (where.x ?? 0.5), y: box.y + box.height * (where.y ?? 0.5) };
  };
  return {
    jump,
    glide,
    /** The pointer over `target`, without a click (a hover). */
    over: async (target, where) => { const to = await middle(target, where); await glide(to.x, to.y); },
    tap: async (target, where) => { const to = await middle(target, where); await glide(to.x, to.y); await sleep(200); await page.mouse.click(to.x, to.y); },
  };
}

/** Every host a captured page asked that is not this machine: the fixture answers everything, so the run ends by naming any. */
const outsideHosts = new Set();
const notesOutside = (request) => {
  const url = new URL(request.url());
  if (/^https?:$/.test(url.protocol) && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) outsideHosts.add(url.hostname);
};

/** A browser context in the README's appearance, Studio dark or light. */
async function readmeContext(browser, theme, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: theme.scheme, locale: "en-US", timezoneId: "UTC", ...options });
  context.on("request", notesOutside);
  const setup = { ...README_SETUP, [skinPreference]: theme.skin, [skinModePreference]: theme.scheme };
  await context.addInitScript(({ setup, cleared }) => {
    for (const [key, value] of Object.entries(setup)) localStorage.setItem(key, value);
    for (const key of cleared) localStorage.removeItem(key);
  }, { setup, cleared: README_CLEARED });
  return context;
}

/** The app, loaded and ready, with the helpers every shot uses. */
async function openApp(context, info) {
  const page = await context.newPage();
  await page.goto(info.appUrl, { waitUntil: "load" });
  await page.waitForSelector("[data-sidebar-bot-row]", { timeout: 120_000 });
  await page.addStyleTag({ content: "[data-achievement-toaster]{display:none !important}" });
  const terms = page.locator("[data-terms-accept]");
  if (await terms.count()) { await terms.click(); await sleep(600); }
  const ui = {
    hand: pointerHand(page),
    openBot: async (key) => { await page.click(`[data-sidebar-bot-row="${info.ids[key].id}"]`); await sleep(1200); },
    toLatest: async () => { const jump = page.getByRole("button", { name: "Jump to latest messages" }); if (await jump.count()) { await jump.first().click().catch(() => {}); await sleep(800); } },
    profileMenu: async (...items) => {
      await page.getByRole("button", { name: "Alex Morgan" }).click();
      for (const item of items) { await sleep(400); await page.getByRole("menuitem", { name: item, exact: true }).click(); }
      await sleep(1500);
    },
    // Settings holds six pages (General, Account, Usage, Bot, Permissions, Vault); `row` is a page's key
    settingsPage: async (row) => {
      await ui.profileMenu("Settings");
      await page.click(`[data-settings-nav-row="${row}"]`);
      await sleep(1500);
    },
    // My profile and one of its tabs (general, achievements, routines, knowledge, analytics)
    myProfile: async (tab) => {
      await ui.profileMenu("My profile");
      await page.click(`[data-my-profile-tab="${tab}"]`);
      await sleep(1500);
    },
    openPanel: async () => { await page.click("[data-bot-header-pill]"); await sleep(1500); },
    // the group's conversation, without its one-time notice about usage
    openGroup: async () => {
      await page.click(`[data-sidebar-group-row="${info.groupId}"]`); await sleep(1500);
      const notice = page.getByText("Group conversations use more");
      if (await notice.count()) { await notice.locator("xpath=..").getByRole("button").first().click().catch(() => {}); await sleep(400); }
      await ui.toLatest();
    },
    // every routine of every bot: My profile > Routines > Open
    openRoutines: async () => {
      await ui.myProfile("routines");
      await page.locator("main").getByRole("button", { name: /Open$/ }).first().click();
      await page.getByRole("button", { name: "Run logs" }).first().waitFor({ timeout: 30_000 });
      await sleep(1500);
    },
    // the Memory page: My profile > Knowledge > Memory
    openMemory: async () => {
      await ui.myProfile("knowledge");
      await page.locator("main").getByRole("button", { name: /^Memory/ }).first().click();
      await page.getByPlaceholder("Search memory").first().waitFor({ timeout: 30_000 });
      await sleep(2000);
    },
  };
  return { page, ui };
}

/** The next fake engine turn (scripts/readme-shots-fixture.ts reads it). */
const writeScene = (info, scene) => writeFile(info.scenePath, JSON.stringify(scene));
/** A reply that streams after a short wait, so the working line shows. */
const streamedScene = (reply, waitMs = 2600, tokenMs = 55) => ({ mode: "voice", env: { FAKE_CLAUDE_FIRST_TOKEN_MS: String(waitMs), FAKE_CLAUDE_TOKEN_MS: String(tokenMs), FAKE_CLAUDE_VOICE_REPLY: reply } });

async function captureAppStill(browser, info, name, theme) {
  const context = await readmeContext(browser, theme);
  const { page, ui } = await openApp(context, info);
  try {
    switch (name) {
      case "chat": await ui.openBot("pixel"); await ui.toLatest(); break;
      case "computer": {
        // where bots work, the disk saver and the built-in browser: Settings > Bot > Bots' computer > Advanced
        await ui.openBot("nova"); await ui.settingsPage("bot");
        await page.getByRole("button", { name: /^Advanced/ }).first().click();
        await page.getByRole("button", { name: "Back to Bot" }).first().waitFor({ timeout: 30_000 });
        await sleep(1200);
        break;
      }
      case "voice": {
        // Voice is a group of Settings > Bot (who speaks, who listens, Live calls)
        await ui.openBot("nova"); await ui.settingsPage("bot");
        await page.locator('[data-voice-providers="person"]').first().waitFor({ timeout: 30_000 });
        await sleep(800);
        break;
      }
      // the accounts the bots use: Settings > Account, under Connected accounts
      case "providers": await ui.openBot("nova"); await ui.settingsPage("account"); break;
    }
    // never keep a picture of the app's error page in place of the surface
    if (await page.getByText("This page hit an error.").count()) throw new Error(`${name}: the app showed its error page, no capture written`);
    await page.screenshot({ path: join(outDir, `${name}${theme.suffix}.png`) });
    console.log(`shot ${name}${theme.suffix}`);
  } finally {
    await context.close();
  }
}

/**
 * A short animated capture: frames of one region of the page, taken while
 * `act` runs, then held. Identical frames merge, the last one lingers, and
 * img2webp (libwebp) writes a looping lossy WebP, and webpmux (libwebp too)
 * sets how long its last frame stays. `quality`: the encoder
 * leaves a pixel as it was when its new colour is close enough, and the
 * lower the quality the wider "close enough" is; a clip that swaps the whole
 * view (a white panel closing over a near-white page) asks for a higher one,
 * or the page before leaves a faint trace. `holdMs`: how long the last frame
 * stays before the loop; `maxMs`: the longest the whole clip may be (the
 * stills shorten until it fits, then the whole clip plays faster, however slow the machine was); `leadMs`: how long the first one does before the action.
 * `frameMs`: the least time between two frames (a mascot that never rests
 * makes every frame new; a slower pace keeps such a clip light). `stillMs`:
 * the longest a frame stays when nothing moves (a wait on the engine is cut
 * to it, so a clip keeps its pace on a slow machine). `viewport`: the size
 * of the window when the default 1440x900 would make the text too small at
 * the width the README shows the clip (D-20261220-139): the app lays itself
 * out for a narrower window, and `region` is the part filmed. `rest`: where
 * the pointer waits before the action and returns after it. `ui.cut(wait)`,
 * in `act`: the frames taken while `wait` runs are left out, so a page that
 * takes its time to load does not show empty in the clip. `pointer: false`:
 * a clip filmed before the pointer (D-20261220-138 covers the five clips of
 * the grid and the group; the next retake of the others gives them theirs).
 */
async function captureClip(browser, info, name, theme, { region, viewport, rest, pointer = true, scale = 1, prepare, act, tailMs = 1500, holdMs = 2200, leadMs = 500, maxMs, quality = 72, frameMs = 80, stillMs = 2500 }) {
  const context = await readmeContext(browser, theme, { deviceScaleFactor: scale, ...(viewport ? { viewport } : {}) });
  if (pointer) await context.addInitScript(drawPointer);
  const { page, ui } = await openApp(context, info);
  const frames = [];
  // `home`: where the pointer waits before the action and returns after it, so the loop closes on the frame it opened on
  let area = region;
  let home;
  try {
    await prepare?.(page, ui);
    // a region that follows the surface (a dialog the app centres) is measured once the surface is there
    if (typeof region === "function") area = await region(page);
    home = rest ?? { x: area.x + area.width * 0.62, y: area.y + 28 };
    if (pointer) { await ui.hand.jump(home.x, home.y); await sleep(400); }
    // the first frame is a settled one: two captures in a row alike (on a busy machine a view was still blank, fading in)
    for (let i = 0, last; i < 25; i++) {
      const shot = await page.screenshot({ clip: area });
      if (last?.equals(shot)) break;
      last = shot;
      await sleep(120);
    }
    let filming = true;
    // a cut: the frames of a wait on the app (a page that loads) are left out, and the clip goes on where the wait ends
    let cutting = false;
    let cutMs = 0;
    ui.cut = async (wait) => {
      const from = Date.now();
      cutting = true;
      try { await wait(); } finally { cutMs += Date.now() - from; cutting = false; }
    };
    const filmed = (async () => {
      while (filming) {
        if (cutting) { await sleep(20); continue; }
        const started = Date.now();
        const at = started - cutMs;
        const png = await page.screenshot({ clip: area });
        if (!cutting) frames.push({ at: Math.max(at, frames.at(-1)?.at ?? 0), png });
        const spent = Date.now() - started;
        if (spent < frameMs) await sleep(frameMs - spent);
      }
    })();
    try {
      await sleep(leadMs);
      await act(page, ui);
      if (pointer) await ui.hand.glide(home.x, home.y);
      await sleep(tailMs);
    } finally {
      // stop filming before the page closes, so a failed step reports its own error
      filming = false;
      await filmed;
    }
  } finally {
    await context.close();
  }
  const dir = await mkdtemp(join(tmpdir(), `readme-clip-${name}-`));
  try {
    const kept = [];
    for (const frame of frames) {
      const last = kept.at(-1);
      if (last && last.png.equals(frame.png)) continue;
      kept.push(frame);
    }
    const args = ["-loop", "0", "-lossy", "-q", String(quality), "-m", "6"];
    // how long each frame shows: the time to the next one, a still cut to `still`; the last one holds
    const shownWith = (still) => kept.map((frame, i) => (kept[i + 1] ? Math.max(60, Math.min(still, kept[i + 1].at - frame.at)) : holdMs));
    let still = stillMs;
    // a clip with a length to keep: on a busy machine the waits grow, so the stills give the time back
    if (maxMs) while (still > 250 && shownWith(still).reduce((sum, ms) => sum + ms, 0) > maxMs) still -= 25;
    let shown = shownWith(still);
    // still too long (every capture was slow): the whole clip plays that much faster, its last frame held as asked
    const length = shown.reduce((sum, ms) => sum + ms, 0);
    if (maxMs && length > maxMs) shown = shown.map((ms, i) => (kept[i + 1] ? Math.max(60, Math.floor(ms * (maxMs - holdMs) / (length - holdMs))) : ms));
    for (let i = 0; i < kept.length; i++) {
      const file = join(dir, `${String(i).padStart(4, "0")}.png`);
      await writeFile(file, kept[i].png);
      args.push("-d", String(shown[i]), file);
    }
    const out = join(outDir, `${name}${theme.suffix}.webp`);
    const encoded = spawnSync("img2webp", [...args, "-o", out], { encoding: "utf8" });
    if (encoded.status !== 0) throw new Error(`img2webp ${name}: ${encoded.stderr}`);
    // the encoder merges the frames that look alike, the still tail included: the last frame goes back to its moment
    const count = Number(spawnSync("webpmux", ["-info", out], { encoding: "utf8" }).stdout.match(/Number of frames: (\d+)/)?.[1]);
    if (count > 1) {
      const held = spawnSync("webpmux", ["-duration", `${holdMs},${count},${count}`, out, "-o", out], { encoding: "utf8" });
      if (held.status !== 0) throw new Error(`webpmux ${name}: ${held.stderr}`);
    }
    console.log(`clip ${name}${theme.suffix}.webp (${kept.length} frames)`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The frame of a clip the README shows in half a column, about 400 px wide
 * (D-20261220-139): the app in a narrow window, its sidebar left out, drawn
 * at one and a half device pixels per CSS pixel. 580 px of the app in 400 px
 * keeps a 14 px line near 10 px; the 1160 px of the wide window gave 5.
 */
// The pointer rests in the title band, between the page's name and its buttons, where nothing reacts.
// A high quality: each of these clips swaps a whole view, and at a lower one the view before leaves a faint trace on a flat background.
const HALF = Object.freeze({ viewport: { width: 860, height: 700 }, region: { x: 280, y: 0, width: 580, height: 700 }, rest: { x: 700, y: 28 }, scale: 1.5, holdMs: 1300, leadMs: 300, maxMs: 7600, quality: 94 });

const CLIPS = {
  // the README's first picture: the whole window, a message sent, the working line, the reply streaming in
  hero: {
    pointer: false,
    region: { x: 0, y: 0, width: 1440, height: 900 },
    prepare: async (_page, ui) => { await ui.openBot("quill"); },
    act: async (page, _ui, info) => {
      await writeScene(info, streamedScene("Here is this week in five lines: the new onboarding shipped, signups are up 12 %, two bugs are fixed and one waits for review, and the pricing page goes live Friday. Want me to post it in the Launch room?"));
      await page.locator("[data-composer] textarea:not([aria-hidden]), textarea:not([aria-hidden])").last().click();
      await page.keyboard.type("Sum up this week for the team in five lines.", { delay: 28 });
      await sleep(300);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.body.innerText.includes("Want me to post it in the Launch room?"), null, { timeout: 60_000 });
      await sleep(800);
    },
    tailMs: 2200,
  },
  // a message sent, the working line, the reply streaming in; its last sentence is its own
  // (the hero clip leaves its reply in this same conversation, so a shared ending is found at once)
  "send-message": {
    pointer: false,
    region: { x: 280, y: 0, width: 1160, height: 900 },
    prepare: async (_page, ui) => { await ui.openBot("quill"); },
    act: async (page, _ui, info) => {
      await writeScene(info, streamedScene("Here is the draft for Friday: a faster signup, the new pricing page and three fixes. I kept it to five lines so it fits the email. Want me to send it to the team?"));
      await page.locator("[data-composer] textarea:not([aria-hidden]), textarea:not([aria-hidden])").last().click();
      await page.keyboard.type("Draft the release notes for Friday from the merged pull requests.", { delay: 28 });
      await sleep(300);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.body.innerText.includes("Want me to send it to the team?"), null, { timeout: 60_000 });
      await sleep(800);
    },
    tailMs: 1800,
  },
  // the mode menu (docs/model-modes.md): the modes, then Custom, a provider and its models
  "model-menu": {
    pointer: false,
    region: { x: 280, y: 380, width: 1160, height: 520 },
    scale: 2,
    prepare: async (_page, ui) => { await ui.openBot("nova"); },
    act: async (page) => {
      await page.getByRole("button", { name: /Claude Sonnet 5/ }).last().click();
      await sleep(1400);
      // each mode shows its tooltip; Custom opens the providers, a provider its models
      for (const mode of ["fast", "expert", "heavy"]) { await page.locator(`[data-mode-row="${mode}"]`).first().hover(); await sleep(1000); }
      await page.locator('[data-mode-row="all"]').first().hover(); await sleep(400);
      await page.locator('[data-mode-row="all"]').first().click(); await sleep(1500);
      const provider = page.getByText("Claude", { exact: true }).last();
      if (await provider.count()) { await provider.hover(); await sleep(700); await provider.click(); await sleep(1800); }
      for (let i = 0; i < 3; i++) { await page.keyboard.press("Escape"); await sleep(250); }
    },
    tailMs: 900,
  },
  // the bot's mascot while it works, then when it is done
  mascot: {
    pointer: false,
    region: { x: 1133, y: 50, width: 307, height: 140 },
    scale: 2,
    prepare: async (_page, ui) => { await ui.openBot("quill"); await ui.openPanel(); },
    act: async (page, _ui, info) => {
      await writeScene(info, streamedScene("Done: the guide now opens with the three steps people ask about most.", 3200));
      await page.locator("[data-composer] textarea:not([aria-hidden]), textarea:not([aria-hidden])").last().click();
      await page.keyboard.type("Put the three most asked questions at the top of the guide.");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.body.innerText.includes("the three steps people ask about most"), null, { timeout: 60_000 });
    },
    tailMs: 2200,
  },
  // a bot's panel, then its page: General, Knowledge and Analytics, and back to the panel
  "bot-page": {
    ...HALF,
    prepare: async (_page, ui) => { await ui.openBot("quill"); await ui.toLatest(); await ui.openPanel(); },
    act: async (page, ui) => {
      await ui.hand.tap(page.getByRole("button", { name: "Edit persona" }));
      await ui.cut(async () => { await page.getByRole("tab", { name: "Knowledge", exact: true }).waitFor({ timeout: 30_000 }); await sleep(450); });
      await sleep(700);
      await ui.hand.tap(page.getByRole("tab", { name: "Knowledge", exact: true }));
      // the editor draws its frame, then the instructions: the clip goes on once they are there
      await ui.cut(async () => { await page.getByText("You are Quill").first().waitFor({ timeout: 30_000 }); await sleep(250); });
      await sleep(800);
      await ui.hand.tap(page.getByRole("tab", { name: "Analytics", exact: true }));
      await ui.cut(async () => { await page.getByText("Top users").first().waitFor({ timeout: 30_000 }); await sleep(500); });
      await sleep(1000);
      await ui.hand.tap(page.getByRole("button", { name: "Close", exact: true }).last());
      // the page slides away over a blank field: one frame of it, held, reads as a flash
      await ui.cut(() => sleep(450)); await sleep(150);
    },
    tailMs: 250,
    // the highest quality: the panel's mascot left a ring on the page's pale background at any lower one
    quality: 100,
    frameMs: 110,
    stillMs: 1000,
  },
  // a bot mentioned in a group answers there
  group: {
    ...HALF,
    // the conversation is drawn before the first frame
    prepare: async (page, ui) => { await ui.openGroup(); await page.getByText("Nothing blocks Friday").first().waitFor({ timeout: 30_000 }); await sleep(800); },
    act: async (page, ui, info) => {
      await writeScene(info, streamedScene("Here is the draft: a faster signup, the new pricing page and the blog redirects. It is in the Library, ready for a last read.", 900, 38));
      await ui.hand.tap(page.locator("[data-composer] textarea:not([aria-hidden]), textarea:not([aria-hidden])").last(), { x: 0.3 });
      // the mention menu offers the bot as soon as its name starts; Enter picks it
      await page.keyboard.type("@Sco", { delay: 70 });
      await sleep(500);
      await page.keyboard.press("Enter");
      await sleep(150);
      await page.keyboard.type("post the release notes draft here.", { delay: 22 });
      await sleep(200);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.body.innerText.includes("ready for a last read."), null, { timeout: 60_000 });
      await sleep(300);
    },
    tailMs: 250,
    frameMs: 110,
    stillMs: 800,
  },
  // one routine among those of every bot: its page, then the runs of its week
  automations: {
    ...HALF,
    prepare: async (_page, ui) => { await ui.openRoutines(); },
    act: async (page, ui) => {
      await ui.hand.tap(page.getByText("Morning briefing").first());
      await ui.cut(async () => { await page.getByText("Instruction", { exact: true }).first().waitFor({ timeout: 30_000 }); await sleep(450); });
      await sleep(1200);
      await ui.hand.tap(page.getByRole("tab", { name: /^Runs/ }).or(page.getByRole("button", { name: /^Runs/ })).first()); await sleep(1700);
      await ui.hand.tap(page.getByRole("button", { name: "Close", exact: true }).last());
      // the page slides away over a blank field: one frame of it, held, reads as a flash
      await ui.cut(() => sleep(450)); await sleep(150);
    },
    tailMs: 250,
    stillMs: 1300,
  },
  // what the bots remember, searched, then the search cleared
  memory: {
    ...HALF,
    prepare: async (_page, ui) => { await ui.openMemory(); },
    act: async (page, ui) => {
      await ui.hand.tap(page.getByPlaceholder("Search memory").first(), { x: 0.3 });
      // typed fast: the page says it is loading from the first letter until the results are there
      await page.keyboard.type("signup", { delay: 45 });
      await ui.cut(async () => { await page.getByText("Search results").first().waitFor({ timeout: 30_000 }); await sleep(200); });
      await sleep(1700);
      await ui.hand.tap(page.getByRole("button", { name: "Clear the search" }).first());
      await page.evaluate(() => document.activeElement?.blur()); await sleep(350);
    },
    tailMs: 250,
    stillMs: 1500,
  },
  // Connections: what is connected, then the apps of each kind
  "connect-apps": {
    viewport: { width: 860, height: 700 },
    scale: 1.5,
    // the dialog itself, wherever the app centres it
    region: async (page) => {
      const box = await page.getByRole("dialog").last().boundingBox();
      if (!box) throw new Error("connect-apps: no Connections dialog to film");
      return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
    },
    prepare: async (page, ui) => { await ui.openBot("nova"); await page.click("[data-sidebar-connect-apps]"); await sleep(1800); await page.setViewportSize({ width: 640, height: 700 }); await sleep(1200); },
    act: async (page, ui) => {
      for (const kind of ["Productivity", "Code", "All"]) { await ui.hand.tap(page.getByRole("button", { name: kind, exact: true })); await sleep(kind === "All" ? 400 : 1100); }
    },
    tailMs: 250,
    holdMs: 1300,
    leadMs: 300,
    maxMs: 7600,
    // a high quality: at a lower one the list of a kind leaves a trace in the next
    quality: 94,
    stillMs: 1200,
  },
  // a routine run from its page, and the run it leaves
  "routine-run": {
    pointer: false,
    region: { x: 840, y: 0, width: 600, height: 900 },
    prepare: async (page, ui) => { await ui.openBot("ledger"); await ui.openPanel(); await page.getByText("Invoice reminders").first().click(); await sleep(1500); },
    act: async (page, _ui, info) => {
      await writeScene(info, streamedScene("Three invoices are unpaid, for $4,820 in all. I drafted a short, friendly reminder for each one; they wait for you in the Library.", 2400));
      await page.getByRole("button", { name: /^Run now/ }).first().click();
      await page.waitForFunction(() => document.body.innerText.includes("they wait for you in the Library."), null, { timeout: 60_000 });
      await sleep(1500);
    },
    tailMs: 1500,
  },
  // the pinned approval card, answered
  "card-answer": {
    pointer: false,
    region: { x: 280, y: 420, width: 1160, height: 480 },
    prepare: async (_page, ui) => { await ui.openBot("pixel"); await ui.toLatest(); },
    act: async (page) => {
      await page.getByRole("button", { name: "Allow once" }).first().hover(); await sleep(700);
      await page.getByRole("button", { name: "Allow once" }).first().click();
      await sleep(2500);
    },
    tailMs: 1200,
  },
};

async function captureApp(chromium, info, names, theme) {
  const browser = await chromium.launch(launchOptions);
  try {
    {
      // first visit: Vite optimizes dependencies and reloads the page; a throwaway load keeps the first shot from being blank
      const warm = await browser.newPage();
      await warm.goto(info.appUrl, { waitUntil: "load" });
      await warm.waitForSelector("[data-sidebar-bot-row]", { timeout: 120_000 }); await sleep(3000);
      await warm.waitForSelector("[data-sidebar-bot-row]", { timeout: 120_000 });
      await warm.close();
    }
    for (const name of names) {
      const shot = SHOTS.find((s) => s.name === name);
      if (shot.kind === "app") await captureAppStill(browser, info, name, theme);
      else {
        const clip = CLIPS[name];
        await captureClip(browser, info, name, theme, { ...clip, act: (page, ui) => clip.act(page, ui, info) });
      }
    }
  } finally {
    await browser.close();
  }
}

async function captureGallery(chromium, names, themeList) {
  const vite = spawn("pnpm", ["exec", "vite", "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(galleryPort), "--strictPort"], {
    cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" }, detached: true,
  });
  let log = "";
  vite.stdout?.on("data", (chunk) => { log += chunk; });
  vite.stderr?.on("data", (chunk) => { log += chunk; });
  const base = `http://127.0.0.1:${galleryPort}/src/gallery`;
  let browser;
  try {
    await waitForServer(`${base}/vault-card.html`);
    browser = await chromium.launch(launchOptions);
    // the galleries' fixtures are partly French; the README reads English,
    // so the few words on a card are swapped before the shot
    const WORDS = [
      ["Osprey", "Nova"], ["Portail Exemple", "Example portal"], ["Exemple travail", "Example work"], ["Exemple admin", "Example admin"], ["Travail", "Work"], ["Perso", "Personal"],
      ["Boutique Exemple", "Example Store"], ["Câble USB-C", "USB-C cable"], ["Chargeur 65 W", "65 W charger"], ["Boutique Audio", "Audio Shop"],
      ["Casque sans fil, réduction de bruit", "Wireless headphones, noise cancelling"], ["Postes Canada", "Canada Post"], ["Retenu au dépôt, adresse à confirmer", "Held at the depot, address to confirm"],
      ["Rapport mensuel", "Monthly report"], ["Dispatch email preview in French", "Welcome email preview"],
    ];
    // swapped now and on every later render (a gallery may draw its card again).
    // Whole words only: a swap also runs on the text it wrote, and "Perso"
    // found again inside "Personal" would grow that word without end.
    const english = (page) => page.evaluate((words) => {
      const patterns = words.map(([from, to]) => [new RegExp(`(?<![\\p{L}\\p{N}])${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu"), to]);
      const swap = () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const before = node.nodeValue ?? "";
          let after = before;
          for (const [pattern, to] of patterns) after = after.replace(pattern, to);
          if (after !== before) node.nodeValue = after;
        }
      };
      swap();
      new MutationObserver(swap).observe(document.body, { subtree: true, childList: true, characterData: true });
    }, WORDS);
    const shoot = async (theme, name, url, selector, viewport, ready, index = 0) => {
      if (!names.includes(name)) return;
      // a selector names the element to shoot; a region ({x, y, width, height}) a part of the page
      const context = await readmeContext(browser, theme, { viewport });
      const page = await context.newPage();
      // the galleries draw fake data; nothing answers /api here
      await page.route("**/api/**", (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not in this gallery" }) }));
      await page.goto(url, { waitUntil: "load" });
      await page.waitForSelector(ready ?? selector, { timeout: 60_000 });
      await sleep(1500);
      await english(page);
      await sleep(300);
      const file = join(outDir, `${name}${theme.suffix}.png`);
      if (typeof selector === "object") await page.screenshot({ path: file, clip: selector, animations: "disabled" });
      else await page.locator(selector).nth(index).screenshot({ path: file, animations: "disabled" });
      console.log(`shot ${name}${theme.suffix}`);
      await context.close();
    };
    for (const theme of themeList) {
      const skin = `skin=${theme.skin}&lang=en`;
      await shoot(theme, "page", `${base}/page-viewer.html?${skin}`, "body", { width: 1440, height: 900 });
      await shoot(theme, "library", `${base}/library-tab.html?${skin}`, { x: 0, y: 0, width: 370, height: 790 }, { width: 1440, height: 900 }, "body");
      await shoot(theme, "vault-card", `${base}/vault-card.html?${skin}&state=pending`, "[data-gallery-card] > *", { width: 820, height: 900 }, "[data-gallery-card]");
      await shoot(theme, "purchase-card", `${base}/outbound-cards.html?${skin}&only=purchase`, "[data-outbound-card]", { width: 820, height: 1400 });
    }
  } finally {
    await browser?.close();
    try { process.kill(-vite.pid, "SIGTERM"); } catch { /* already gone */ }
    if (process.exitCode) console.error(log.slice(-2000));
  }
}

/**
 * The phone apps, paired with the same fixture: the iPhone in portrait
 * (ios/parity/capture.sh), the iPad in landscape (ios/parity/desktop/
 * capture-ipad.sh, whose UI test turns the device). Both reuse the parity
 * build (ios/parity/build) and their own simulators, deleted at the end.
 */
async function captureIos(info, names, theme) {
  if (!info.phone) throw new Error("the fixture printed no paired phone session");
  const work = await mkdtemp(join(tmpdir(), "readme-ios-"));
  const session = join(work, "session.json");
  await writeFile(session, JSON.stringify(info.phone));
  const run = (script, args, env) => {
    const result = spawnSync("bash", [join(root, script), ...args], { cwd: root, stdio: "inherit", env: { ...process.env, PARITY_SESSION: session, PARITY_OUT: work, PARITY_WAIT: "12", PARITY_APPEARANCE: theme.scheme, ...env } });
    if (result.status !== 0) throw new Error(`${script} failed (${result.status})`);
  };
  const built = existsSync(join(root, "ios", "parity", "build", "Build", "Products", "Debug-iphonesimulator", "Sagax.app"));
  try {
    const iphone = [["ios-iphone-home", "01-home"], ["ios-iphone-chat", "02-chat"]].filter(([name]) => names.includes(name));
    // screens that draw the fixture as it is (chat-approval and chat-markdown add rows of their own)
    const ipad = [["ios-ipad-chat", "chat-top", "Pixel"], ["ios-ipad-panel", "panel-details", "Ledger"]].filter(([name]) => names.includes(name));
    // the iPad script builds for testing (its rotation is a UI test); the iPhone one then reuses that build
    for (const [name, screen, chat] of ipad) {
      run("ios/parity/desktop/capture-ipad.sh", [...(built || name !== ipad[0][0] ? ["--skip-build"] : []), "--viewport", "1366x1024", screen], { PARITY_SIM_PREFIX: "readme", PARITY_EXTRA_ARGS: `-paritySkin ${theme.skin} -parityChat ${chat}` });
      const shot = readdirSync(work).find((file) => file.startsWith("ipad-1366x1024-") && file.endsWith(`-${screen}.png`));
      await copyFile(join(work, shot), join(outDir, `${name}${theme.suffix}.png`));
      console.log(`shot ${name}${theme.suffix}`);
    }
    if (iphone.length) {
      run("ios/parity/capture.sh", ["--skip-build", ...iphone.map(([, screen]) => screen)], { PARITY_DEVICE: "readme-iphone", PARITY_SKIN: theme.skin, PARITY_EXTRA_ARGS: "-parityChat Pixel" });
      for (const [name, screen] of iphone) { await copyFile(join(work, `${screen}.png`), join(outDir, `${name}${theme.suffix}.png`)); console.log(`shot ${name}${theme.suffix}`); }
      // capture.sh keeps its simulator; this one was made for the README only
      const list = JSON.parse(spawnSync("xcrun", ["simctl", "list", "devices", "-j"], { encoding: "utf8" }).stdout);
      for (const device of Object.values(list.devices).flat()) {
        if (device.name !== "readme-iphone") continue;
        spawnSync("xcrun", ["simctl", "shutdown", device.udid]);
        spawnSync("xcrun", ["simctl", "delete", device.udid]);
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

await mkdir(outDir, { recursive: true });
const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
const selected = SHOTS.filter((shot) => wants(shot.name) && (shot.kind !== "ios" || withIos));
const galleryNames = selected.filter((s) => s.kind === "gallery").map((s) => s.name);
if (galleryNames.length) await captureGallery(chromium, galleryNames, themes.map((name) => THEMES[name]));
const fixtureNames = selected.filter((s) => s.kind !== "gallery");
if (fixtureNames.length) {
  // one fixture per theme: the approval clip answers the card the other shots show
  for (const theme of themes.map((name) => THEMES[name])) {
    const { info, stop } = await fixtureInfo();
    try {
      const appFirst = fixtureNames.filter((s) => s.kind === "app" && !s.late).map((s) => s.name);
      if (appFirst.length) await captureApp(chromium, info, appFirst, theme);
      const ios = fixtureNames.filter((s) => s.kind === "ios").map((s) => s.name);
      if (ios.length) await captureIos(info, ios, theme);
      const rest = fixtureNames.filter((s) => s.kind === "clip" || s.late).map((s) => s.name);
      if (rest.length) await captureApp(chromium, info, rest, theme);
    } finally {
      await stop();
    }
  }
}
console.log(outsideHosts.size ? `outside hosts asked by the pages: ${[...outsideHosts].join(", ")}` : "the pages asked no host outside this machine");
