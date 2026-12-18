// Selecting a thread opens it at its latest message and nothing moves after
// that (#8325), end to end and headless: a real server (the verification
// fixture, fake engine), the real renderer in a headless Chromium (the same
// isolated preview the captures mount), conversation threads on, one bot with
// two threads of short turns whose steps draw no row, as a bot's turns do.
// Every painted frame is sampled from the click on: what the pane shows, how
// far it is from the bottom, where each drawn row sits. The rules:
//   - the first frame of the thread is at its latest message, the pane full
//     of drawn rows: no empty placeholder is on screen;
//   - from that frame on no row moves: the pane does not fill and shift row
//     by row after the click;
//   - the same when the reader had scrolled up in the thread they leave.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a chrome-headless-shell or Chrome binary). Without one it is skipped with
// a notice; SAGAX_UI_E2E=1 makes the missing browser a failure.
// SAGAX_THREAD_SELECT_OUT keeps the painted frames of each selection there.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../control-omb.ts";
import { fixtureApi, mountPreview, type MountedPreview } from "./preview-fixture.ts";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping thread-select ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

// Bottom-follow allows subpixel slack (BOTTOM_FOLLOW_THRESHOLD).
const SLACK = 4;
const TURNS = 12;
const out = process.env.SAGAX_THREAD_SELECT_OUT;

/** One painted frame of the transcript pane. */
interface Frame {
  /** The newest row drawn: tells which thread is on screen. */
  last: string;
  /** How far the pane is from its bottom. */
  gap: number;
  /** Placeholders (rows not drawn yet) inside the part of the pane a person sees. */
  placeholders: number;
  /** Drawn rows on screen, and where each one ends. */
  rows: Record<string, number>;
}

suite("selecting a thread opens it at its latest message, without a jump (#8325)", () => {
  let fixture: VerificationServer | undefined;
  let ui: MountedPreview | undefined;
  let browser: Browser | undefined;
  let page: Page;
  let first = "";
  let second = "";

  beforeAll(async () => {
    fixture = await launchVerificationServer();
    const url = fixture.info.url;
    const api = fixtureApi(url, { headers: { origin: url } });
    const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
    const { bot } = await cli("new-bot", "--name", "Pepper");
    const say = async (threadId: string, text: string) => {
      await api("POST", `/api/bots/${bot.id}/messages`, { threadId, text });
      await cli("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30");
    };
    first = bot.activeTaskId;
    for (let turn = 1; turn <= TURNS; turn++) await say(first, `first ${turn}: is the backup done?`);
    second = (await api("POST", `/api/bots/${bot.id}/tasks`, {})).task.threadId as string;
    for (let turn = 1; turn <= TURNS; turn++) await say(second, `second ${turn}: and the tickets?`);
    const terms = await api("GET", "/api/me/terms");
    if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });

    ui = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__thread-select.html", title: "Thread select", logLevel: "error" });
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
    page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    await page.addInitScript(() => {
      localStorage.setItem("omb-show-threads", "1");
      localStorage.setItem("omb-threads-location", "sidebar");
      localStorage.setItem("omb-language", "en");
    });
    await page.goto(ui.previewUrl, { waitUntil: "load" });
    await page.waitForSelector("textarea", { timeout: 30_000 });
    await page.waitForSelector(`[data-sidebar-thread-row="${first}"]`, { timeout: 30_000 });
    // the open thread's rows, so the first selection's newest() is never empty
    await page.waitForSelector("[data-transcript-viewport] [data-mid]", { timeout: 30_000 });
    // the achievement toasts are not the subject
    for (let tries = 0; tries < 6; tries++) {
      const closed = await page.evaluate(() => {
        const close = document.querySelector<HTMLButtonElement>(".achievement-toast-close");
        close?.click();
        return Boolean(close);
      });
      if (!closed) break;
      await page.waitForFunction(() => document.querySelector(".achievement-toast-close") === null, undefined, { timeout: 30_000 });
    }
    // Every painted frame. A ResizeObserver made in the frame's animation
    // callback is told last, after the transcript's own observers have put
    // the pane where it is painted: what it reads is what the person sees.
    await page.evaluate(() => {
      const state = { frames: [] as unknown[] };
      (window as unknown as { __painted: typeof state }).__painted = state;
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;left:-9px;top:0;width:1px;height:1px;pointer-events:none";
      document.body.append(probe);
      const read = () => {
        const scroller = document.querySelector<HTMLElement>("[data-transcript-viewport]");
        const log = scroller?.querySelector<HTMLElement>('[role="log"]');
        if (!scroller || !log) return;
        const box = scroller.getBoundingClientRect();
        // the composer floats over the end of the pane: its padding is not read
        const seenBottom = box.bottom - parseFloat(getComputedStyle(log).paddingBottom);
        const rows: Record<string, number> = {};
        const mids = [...scroller.querySelectorAll("[data-mid]")];
        for (const row of mids) {
          const drawn = row.lastElementChild?.getBoundingClientRect();
          if (!drawn || drawn.height === 0 || drawn.bottom <= box.top || drawn.top >= seenBottom) continue;
          rows[row.getAttribute("data-mid")!] = Math.round(drawn.bottom - box.top);
        }
        let placeholders = 0;
        for (const held of scroller.querySelectorAll('[data-virtual-row="held"]')) {
          const rect = held.getBoundingClientRect();
          if (rect.height > 0 && rect.bottom > box.top + 1 && rect.top < seenBottom - 1) placeholders++;
        }
        state.frames.push({
          last: mids.at(-1)?.getAttribute("data-mid") ?? "",
          gap: Math.round(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight),
          placeholders,
          rows,
        });
      };
      let observer: ResizeObserver | undefined;
      const tick = () => {
        observer?.disconnect();
        observer = new ResizeObserver(read);
        observer.observe(probe);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    await ui?.close();
    await fixture?.close();
  }, 60_000);

  const painted = () => page.evaluate(() => (window as unknown as { __painted: { frames: Frame[] } }).__painted.frames.splice(0)) as Promise<Frame[]>;
  const newest = () => page.evaluate(() => [...document.querySelectorAll("[data-transcript-viewport] [data-mid]")].at(-1)?.getAttribute("data-mid") ?? "");

  /** Click the thread's row, then every painted frame from the first one that shows it. */
  async function select(threadId: string, name: string): Promise<Frame[]> {
    const before = await newest();
    await painted();
    const capture = out ? await record(name) : undefined;
    await page.locator(`[data-sidebar-thread-row="${threadId}"]`).first().click();
    await page.waitForFunction((was) => {
      const last = [...document.querySelectorAll("[data-transcript-viewport] [data-mid]")].at(-1)?.getAttribute("data-mid");
      return Boolean(last) && last !== was;
    }, before, { timeout: 30_000 });
    // thirty painted frames of the new thread, so the count holds at any frame rate
    await page.waitForFunction((was) => {
      const frames = (window as unknown as { __painted?: { frames: { last: string }[] } }).__painted?.frames;
      if (!frames) return false;
      const from = frames.findIndex((frame) => frame.last !== "" && frame.last !== was);
      return from >= 0 && frames.length - from >= 30;
    }, before, { timeout: 30_000 });
    await capture?.();
    const frames = await painted();
    const from = frames.findIndex((frame) => frame.last !== "" && frame.last !== before);
    expect(from, "the thread never came on screen").toBeGreaterThanOrEqual(0);
    return frames.slice(from);
  }

  /** SAGAX_THREAD_SELECT_OUT: the frames Chromium paints, as it paints them. */
  async function record(name: string): Promise<() => Promise<void>> {
    const dir = join(out!, name);
    mkdirSync(dir, { recursive: true });
    const client = await page.context().newCDPSession(page);
    const started = Date.now();
    let count = 0;
    client.on("Page.screencastFrame", (frame) => {
      writeFileSync(join(dir, `${String(++count).padStart(4, "0")}-${Date.now() - started}ms.jpg`), Buffer.from(frame.data, "base64"));
      void client.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
    });
    await client.send("Page.startScreencast", { format: "jpeg", quality: 70, everyNthFrame: 1 });
    return async () => {
      await client.send("Page.stopScreencast").catch(() => {});
      await client.detach().catch(() => {});
    };
  }

  /** The largest move of a row between two frames that both draw it. */
  function largestMove(frames: Frame[]): number {
    let largest = 0;
    for (let index = 1; index < frames.length; index++) {
      for (const [id, bottom] of Object.entries(frames[index]!.rows)) {
        const was = frames[index - 1]!.rows[id];
        if (was !== undefined) largest = Math.max(largest, Math.abs(bottom - was));
      }
    }
    return largest;
  }

  function expectOpenedAtLatest(frames: Frame[]) {
    expect(frames.length).toBeGreaterThan(20);
    const opening = frames[0]!;
    expect(opening.gap, "the first frame is not at the latest message").toBeLessThanOrEqual(SLACK);
    expect(opening.placeholders, "the first frame shows rows that are not drawn yet").toBe(0);
    expect(Math.max(...frames.map((frame) => frame.gap)), "the pane left the latest message").toBeLessThanOrEqual(SLACK);
    expect(Math.max(...frames.map((frame) => frame.placeholders)), "an empty placeholder came on screen").toBe(0);
  }

  it("draws a thread opened for the first time at its latest message and keeps every row still", async () => {
    // the page opened on the newest thread; the other one was never drawn
    const frames = await select(first, "first-open");
    expectOpenedAtLatest(frames);
    expect(largestMove(frames), "rows moved after the thread came on screen").toBeLessThanOrEqual(1);
  }, 60_000);

  it("draws a thread seen before the same way", async () => {
    const frames = await select(second, "seen-before");
    expectOpenedAtLatest(frames);
  }, 60_000);

  it("opens the next thread at its latest message after the reader scrolled up in this one", async () => {
    const pane = await page.locator("[data-transcript-viewport]").boundingBox();
    await page.mouse.move(pane!.x + pane!.width / 2, pane!.y + pane!.height / 2);
    for (let step = 0; step < 4; step++) {
      await page.mouse.wheel(0, -200);
      await page.waitForTimeout(60);
    }
    await page.waitForSelector('[aria-label="Jump to latest messages"]');
    const frames = await select(first, "after-scroll-up");
    expectOpenedAtLatest(frames);
    expect(await page.locator('[aria-label="Jump to latest messages"]').count()).toBe(0);
  }, 60_000);
});
