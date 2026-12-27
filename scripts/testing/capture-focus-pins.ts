// Headless captures of the surfaces focus-pins.css styles (#11044), against
// a disposable fake-engine server: the chat column with the focus rail active,
// the split layout with and without the rail, and the normal chat with its
// header bar, at 390 and 1440 px. Run it on a before tree and on the changed
// tree with different prefixes; the pairs must come out identical.
//   node --experimental-strip-types scripts/testing/capture-focus-pins.ts <outDir> [prefix] [skin] [lang]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { launchVerificationServer, runControlOmb } from "../control-omb.ts";
import { mountPreview, type MountedPreview } from "./preview-fixture.ts";

const outDir = resolve(process.argv[2] ?? ".omb-scratch/focus-pins");
const prefix = process.argv[3] ?? "after";
const skin = process.argv[4] ?? "midnight";
const lang = process.argv[5] ?? "en";
mkdirSync(outDir, { recursive: true });

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];

// SAGAX_CAPTURE_FIXTURE reuses a running fixture (same bots, same message
// times, so the before and after pairs differ only by the tree); SAGAX_CAPTURE_STATE
// remembers the created ids between the two runs.
const fixtureUrl = process.env.SAGAX_CAPTURE_FIXTURE ?? "";
const stateFile = process.env.SAGAX_CAPTURE_STATE ?? "";
const browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath: process.env.SAGAX_CAPTURE_CHROME } : { executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" }) });
const fixture = fixtureUrl
  ? { info: { url: fixtureUrl }, close: async () => {} }
  : await launchVerificationServer();
let ui: MountedPreview | undefined;
try {
  const url = fixture.info.url;
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${url}${path}`, { method, headers: { "content-type": "application/json", origin: url }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return response.json() as Promise<any>;
  };
  const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
  const state = stateFile && existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : null;
  let main: any, side: any, third: any, group: any;
  if (state) {
    ({ main, side, third, group } = state);
  } else {
    ({ bot: main } = await cli("new-bot", "--name", "Pepper"));
    ({ bot: side } = await cli("new-bot", "--name", "Scout"));
    ({ bot: third } = await cli("new-bot", "--name", "Juniper"));
    const say = async (bot: any, text: string) => {
      await api("POST", `/api/bots/${bot.id}/messages`, { threadId: bot.activeTaskId, text, singleStream: true });
      await cli("wait", "--bot", bot.id, "--task", bot.activeTaskId, "--timeout", "30");
    };
    await say(main, "Summarize today's open tasks.");
    await say(side, "Draft the weekly backup check list.");
    const created = await api("POST", "/api/groups", { name: "Crew", memberIds: [side.id, third.id], setup: { bulletin: "", defaultResponder: { kind: "member", botId: side.id } } });
    group = created.group ?? created;
    const terms = await api("GET", "/api/me/terms");
    if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
    if (stateFile) writeFileSync(stateFile, JSON.stringify({ main, side, third, group }));
  }

  const splitLayout = {
    type: "split", id: "split-capture", dir: "row", sizes: [0.34, 0.33, 0.33],
    children: [
      { type: "leaf", id: "pane-bot", target: { kind: "bot", botId: side.id } },
      { type: "leaf", id: "main", target: null },
      { type: "leaf", id: "pane-group", target: { kind: "group", groupId: group.id } },
    ],
  };
  ui = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__focus.html", title: "Focus pins", logLevel: "error" });
  const shots = [
    { name: "chat-focus-rail", focus: "on", split: false },
    { name: "split", focus: "off", split: true },
    { name: "split-focus-rail", focus: "on", split: true },
    { name: "chat-normal", focus: "off", split: false },
  ];
  // Warm-up: open Pepper's chat once so the server-side read state is the
  // same in both runs (the NEW divider shows only on the first open).
  {
    const warm = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await warm.addInitScript(([skinName, language]) => {
      localStorage.setItem("omb-show-threads", "0");
      localStorage.setItem("omb-skin", skinName);
      localStorage.setItem("omb-language", language);
      localStorage.setItem("sagax.focusPins.v1", "off");
    }, [skin, lang]);
    for (let tries = 0; ; tries++) {
      try { await warm.goto(`${ui.previewUrl}?skin=${encodeURIComponent(skin)}&lang=${encodeURIComponent(lang)}`, { waitUntil: "load", timeout: 90_000 }); break; }
      catch (error) { if (tries >= 2) throw error; console.log(`warm goto retry after: ${String(error).slice(0, 120)}`); }
    }
    await warm.waitForSelector("textarea", { timeout: 30_000 });
    await warm.waitForTimeout(1_500);
    await warm.evaluate((name) => {
      const row = [...document.querySelectorAll<HTMLElement>("nav [role='button'], nav button, aside button, aside [role='button']")].find((candidate) => (candidate.textContent ?? "").trim().startsWith(name));
      row?.click();
    }, "Pepper");
    await warm.waitForTimeout(1_500);
    await warm.close();
  }
  for (const { width, height } of VIEWPORTS) {
    for (const shot of shots) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: "reduce" });
      await page.addInitScript(([skinName, language, focus, stored]) => {
        localStorage.setItem("omb-show-threads", "0");
        localStorage.setItem("omb-skin", skinName);
        localStorage.setItem("omb-language", language);
        localStorage.setItem("sagax.focusPins.v1", focus);
        if (stored) localStorage.setItem("sagax.splitView.layout.v1", stored);
      }, [skin, lang, shot.focus, shot.split ? JSON.stringify(splitLayout) : ""]);
      for (let tries = 0; ; tries++) {
        try { await page.goto(`${ui.previewUrl}?skin=${encodeURIComponent(skin)}&lang=${encodeURIComponent(lang)}`, { waitUntil: "load", timeout: 90_000 }); break; }
        catch (error) { if (tries >= 2) throw error; console.log(`goto retry after: ${String(error).slice(0, 120)}`); }
      }
      await page.waitForSelector("textarea", { timeout: 30_000 });
      await page.waitForTimeout(1_500);
      // the main chat shows Pepper: pick its sidebar row (through the drawer on a phone)
      await page.evaluate((name) => {
        const find = () => [...document.querySelectorAll<HTMLElement>("nav [role='button'], nav button, aside button, aside [role='button']")].find((candidate) => (candidate.textContent ?? "").trim().startsWith(name));
        let row = find();
        if (!row) document.querySelector<HTMLElement>("[data-drawer-button]")?.click();
        row = row ?? find();
        row?.click();
      }, "Pepper");
      await page.waitForTimeout(1_000);
      for (let tries = 0; tries < 6; tries++) {
        const closed = await page.evaluate(() => {
          const close = document.querySelector<HTMLButtonElement>(".achievement-toast-close");
          if (!close) return false;
          close.click();
          return true;
        });
        if (!closed) break;
        await page.waitForTimeout(600);
      }
      // the group section settles a beat after the others: wait for its text
      await page.waitForFunction(() => document.body.textContent?.includes("responds by default") ?? false, { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(900);
      const file = `${outDir}/${prefix}-${shot.name}-${width}.png`;
      await page.screenshot({ path: file });
      console.log(`wrote ${file}`);
      await page.close();
    }
  }
} finally {
  await ui?.close();
  await fixture.close();
  await browser.close();
}