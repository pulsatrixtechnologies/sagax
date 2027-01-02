// The blocks of a reply keep one width from the moment they are drawn until
// the reply is done (#10845), in the built client with a real server and the
// fake engine, headless. A chart or a table holds the other blocks of its reply
// to the reading width (--chat-prose-max, 704 px) from the start, so nothing
// narrows when a table comes after a chart, or when the reply settles.
//
// Needs the built client (pnpm exec vite build) and a Chromium for Playwright
// (its own, or SAGAX_CAPTURE_CHROME). Without them it is skipped with a
// notice; SAGAX_UI_E2E=1 makes the missing piece a failure.
// SAGAX_CHAT_WIDTHS_DIST measures another build, SAGAX_CHAT_WIDTHS_LOG prints
// every measure, SAGAX_CHAT_WIDTHS_OUT names a folder for captures.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../control-omb.ts";
import { CHAT_WIDTH_KEY } from "../../src/lib/chat-width-preference.ts";
import { INTERFACE_LAYOUT_KEY } from "../../src/lib/interface-layout.ts";
import { SKIN_KEY } from "../../src/lib/skins.ts";
import { completionPatch } from "../../src/lib/onboarding.ts";
import { serveFiles, type PageFiles } from "./browser-page.ts";
import { fixtureApi } from "./preview-fixture.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = process.env.SAGAX_CHAT_WIDTHS_DIST || join(root, "dist");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const ready = existsSync(join(dist, "index.html")) && Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!ready && !required) console.log("skipping chat block widths ui e2e: it needs the built client and a Chromium for Playwright");
const outDir = process.env.SAGAX_CHAT_WIDTHS_OUT;
const suite = ready || required ? describe : describe.skip;

const words = "The queue moved since this morning and the first answer time holds steady for every team. ";
const table = "| Team | Open | Closed |\n| --- | --- | --- |\n| North | 12 | 30 |\n| South | 8 | 21 |\n| East | 5 | 17 |";
const chart = "```chart\n" + JSON.stringify({
  type: "bar", title: "Tickets per team", xLabel: "Team", yLabel: "Tickets", labels: ["North", "South", "East", "West", "Night shift"],
  series: [{ name: "Closed", values: [30, 21, 17, 26, 9] }, { name: "Open", values: [12, 8, 5, 11, 3] }],
}, null, 1) + "\n```";
const prose = words.repeat(3);
const longNames = "```chart\n" + JSON.stringify({
  type: "bar", title: "Answers per team", labels: ["North", "South", "East", "West", "Night shift"],
  series: [{ name: "Closed before the end of the promised answer time", values: [35, 12345, 17, 26, 98765] }, { name: "Open and waiting for an answer from somebody else", values: [12, 8, 5, 11, 1234567] }],
}) + "\n```";
const inside = (text: string, margin: string) => text.split("\n").map((line) => margin + line).join("\n");
const REPLIES = {
  table: [words, table, prose],
  chart: [words, chart, prose],
  "table then chart": [words, table, prose, chart, prose],
  "chart then table": [words, chart, prose, table, prose],
  "chart last": [words, table, chart],
  "long names": [words, longNames],
  "chart in a quote": [words, inside(chart, "> "), prose],
  "chart in a quote then table": [words, inside(chart, "> "), prose, table],
  "chart in a list": [words, `- North leads.\n\n${inside(chart, "  ")}\n\n- South follows.`, prose],
  "chart in a numbered list": [words, `1. North leads.\n\n${inside(chart, "   ")}\n\n2. South follows.`, prose],
};
type Reply = keyof typeof REPLIES;

interface Box { kind: string; drawn: boolean; top: number; width: number; height: number; notes: number }
interface Frame { live: boolean; width: number; height: number; blocks: Box[] }

suite("the widths of a reply's blocks", () => {
  let fixture: VerificationServer | undefined;
  let browser: Browser | undefined;
  let url = "";
  let botId = "";
  let cli: (...args: string[]) => Promise<any>;
  let api: ReturnType<typeof fixtureApi>;
  const files: PageFiles = new Map();

  const answers = async (reply: Reply) => {
    const wrapper = join(fixture!.info.dataDir, `chat-widths-${reply.replaceAll(" ", "-")}.mjs`);
    const env = { FAKE_CLAUDE_TOOL_CALLS: "[]", FAKE_CLAUDE_MODE: "voice", FAKE_CLAUDE_TOKEN_MS: "20", FAKE_CLAUDE_VOICE_REPLY: REPLIES[reply].join("\n\n") };
    writeFileSync(wrapper, ["#!/usr/bin/env node",
      ...Object.entries(env).map(([key, value]) => `process.env.${key} = ${JSON.stringify(value)};`),
      `await import(${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-claude-cli.ts")).href)});`,
    ].join("\n"), { mode: 0o700 });
    await api("PATCH", "/api/instances/claude", { cli: wrapper });
  };

  beforeAll(async () => {
    fixture = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
    url = fixture.info.url;
    api = fixtureApi(url, { headers: { origin: url } });
    cli = (...args) => runControlOmb([...args, "--url", url]) as Promise<any>;
    botId = (await cli("new-bot", "--name", "Ada")).bot.id;
    const terms = await api("GET", "/api/me/terms");
    if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
    await api("PUT", "/api/config", completionPatch());
    await answers("table");
    await cli("send", "--bot", botId, "--text", "First question.");
    await cli("wait", "--bot", botId, "--timeout", "60");
    browser = await chromium.launch({ executablePath, headless: true });
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await fixture?.close();
  }, 60_000);

  const open = async (layout: string, width: number, storage: Record<string, string> = {}): Promise<Page> => {
    const context = await browser!.newContext({ viewport: { width, height: 1_000 } });
    await serveFiles(context, new URL(url).origin, files);
    await context.addInitScript((entries) => { for (const [key, value] of entries) localStorage.setItem(key, value); },
      Object.entries({ [INTERFACE_LAYOUT_KEY]: layout, "omb-language": "en", ...storage }));
    const page = await context.newPage();
    await page.goto(url);
    await page.locator("[data-transcript-viewport] [data-mid]").last().waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForTimeout(1_000);
    return page;
  };

  /** Write one reply, its blocks read at every frame from its first word until it has settled. */
  const write = async (page: Page, reply: Reply, capture?: string): Promise<Frame[]> => {
    await answers(reply);
    await page.evaluate(() => {
      const state = { frames: [] as Frame[], on: true };
      (window as unknown as { widths?: typeof state }).widths = state;
      let seen = false;
      const look = () => {
        if (!state.on) return;
        const live = document.querySelector("[data-live-reply] [data-chat-bubble]");
        seen ||= Boolean(live);
        const bubble = live ?? (seen ? [...document.querySelectorAll("[data-transcript-viewport] [data-chat-bubble]")].at(-1) : undefined);
        if (bubble) {
          const around = bubble.getBoundingClientRect();
          state.frames.push({
            live: Boolean(live), width: around.width, height: around.height,
            blocks: [...bubble.querySelectorAll(".chat-md > *, .chat-md > :is(ul, ol, blockquote) .chat-chart")].map((block) => {
              // the table's own surface: the block around it is as wide as the bubble
              const surface = block.querySelector(":scope > .rich-table");
              const box = (surface ?? block).getBoundingClientRect();
              return { kind: surface ? "table" : block.matches(".chat-chart") ? (block.matches(".chat-md > *") ? "chart" : "chart-inside") : block.matches("blockquote") ? "quote" : "text", drawn: Boolean(block.querySelector("svg[role=img]")), notes: block.querySelectorAll("ul li").length, top: box.top - around.top, width: box.width, height: box.height };
            }),
          });
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await cli("send", "--bot", botId, "--text", `Show the ${reply}.`);
    const live = page.locator("[data-live-reply]");
    await live.waitFor({ timeout: 30_000 });
    if (capture) {
      await live.locator(".rich-table tbody tr").nth(2).waitFor({ timeout: 30_000 });
      await page.screenshot({ path: `${capture}-streamed.png` });
    }
    await cli("wait", "--bot", botId, "--timeout", "60");
    await live.waitFor({ state: "detached", timeout: 30_000 });
    await page.waitForTimeout(800);
    if (capture) await page.screenshot({ path: `${capture}-settled.png` });
    return page.evaluate(() => {
      const state = (window as unknown as { widths: { frames: Frame[]; on: boolean } }).widths;
      state.on = false;
      return state.frames;
    });
  };

  /** How far each block moves: its width from its first frame on, and every box once the reply is done. */
  const movement = (frames: Frame[]) => {
    const rich = frames.slice(frames.findIndex((frame) => frame.blocks.some((block) => block.kind !== "text")));
    const last = frames.filter((frame) => frame.live).at(-1)!;
    const done = frames.filter((frame) => !frame.live);
    const spread = (values: number[]) => Math.round(100 * (Math.max(...values) - Math.min(...values))) / 100;
    const widths = last.blocks.map((_block, index) => spread(rich.flatMap((frame) => frame.blocks[index]?.width ?? [])));
    const settle = spread([0, ...done.flatMap((frame) => [frame.height - last.height, frame.width - last.width,
      ...last.blocks.flatMap((block, index) => {
        const now = frame.blocks[index];
        return now ? [now.top - block.top, now.width - block.width, now.height - block.height] : [Infinity];
      })]).map(Math.abs)]);
    // a chart's height from the last frame it was still being written: its legend's
    // room grows with the names as they come, like any text, and not when it is drawn.
    // That last written frame counts only when it already held every name of the legend:
    // on a slow machine the last name and the end of the chart can land in one frame,
    // and the row that name adds is then growth by new text, not a jump at drawing.
    const drawnAt = rich.findIndex((frame) => frame.blocks.some((block) => block.drawn));
    const names = drawnAt < 0 ? 0 : Math.max(...rich[drawnAt].blocks.filter((block) => block.kind.startsWith("chart")).map((block) => block.notes));
    const charts = drawnAt < 0 ? [] : rich.slice(Math.max(0, drawnAt - 1)).flatMap((frame) => frame.blocks.filter((block) => block.kind.startsWith("chart") && (block.drawn || block.notes === names)).map((block) => block.height));
    return { frames: frames.length, widths, settle, chartHeight: charts.length ? spread(charts) : 0,
      last: last.blocks.map((block) => `${block.kind} ${block.width.toFixed(1)}x${block.height.toFixed(1)}`), bubble: last.width };
  };

  const check = async (page: Page, reply: Reply, label: string, capture?: string) => {
    const found = movement(await write(page, reply, capture));
    if (process.env.SAGAX_CHAT_WIDTHS_LOG) console.log(JSON.stringify({ label, reply, ...found }));
    expect.soft(Math.max(...found.widths), `${label}, ${reply}: a block changed width`).toBeLessThanOrEqual(0.5);
    expect.soft(found.chartHeight, `${label}, ${reply}: the chart changed height`).toBeLessThanOrEqual(0.5);
    expect.soft(found.settle, `${label}, ${reply}: a block moved when the reply was done`).toBeLessThanOrEqual(0.5);
    return found;
  };

  describe.each(["sagax", "grok", "claude"])("in the %s layout", (layout) => {
    it.each([1440, 1280, 1024, 800])("stay the same while the reply is written and once it is done, at %i px", async (width) => {
      const page = await open(layout, width);
      try {
        for (const reply of (Object.keys(REPLIES) as Reply[]).filter((each) => each !== "long names")) {
          const found = await check(page, reply, `${layout} ${width}`);
          // a quote, and a chart inside another block, have a margin of their own;
          // the others: 704 px, or what the bubble leaves when it is narrower
          const room = await page.locator("[data-transcript-viewport] [data-chat-bubble]").last().evaluate((bubble) => bubble.querySelector(".chat-md")!.getBoundingClientRect().width);
          for (const block of found.last.filter((each) => !/^(chart-inside|quote) /.test(each))) expect.soft(Number.parseFloat(block.split(" ")[1]!), `${layout} ${width}, ${reply}: ${block}`).toBeCloseTo(Math.min(704, room), 0);
        }
      } finally { await page.context().close(); }
    }, 180_000);
  });

  it("stay the same when the conversation fills the window", async () => {
    const page = await open("sagax", 1440, { [CHAT_WIDTH_KEY]: "full" });
    try {
      const found = await check(page, "chart then table", "sagax 1440 full");
      expect(found.bubble).toBeGreaterThan(900);
      expect(found.last.find((block) => block.startsWith("chart"))).toMatch(/^chart 704\.0x/);
      // #11817: in a quote or a list, that width less the quote's or the list's own margin
      for (const reply of ["chart in a quote", "chart in a quote then table", "chart in a list", "chart in a numbered list"] as const) {
        const inner = (await check(page, reply, "sagax 1440 full")).last.find((block) => block.startsWith("chart-inside"))!;
        expect.soft(Number.parseFloat(inner.split(" ")[1]!), reply).toBeGreaterThan(650);
        expect.soft(Number.parseFloat(inner.split(" ")[1]!), reply).toBeLessThan(704);
      }
    } finally { await page.context().close(); }
  }, 90_000);

  it.each(["light", "dark"] as const)("a chart at that width keeps its words, its legend and its tooltip whole, %s", async (tone) => {
    const page = await open("sagax", 1440, { [SKIN_KEY]: tone === "light" ? "daylight" : "claude-dark" });
    try {
      if (outDir) mkdirSync(outDir, { recursive: true });
      await check(page, "chart then table", `sagax 1440 ${tone}`, outDir && join(outDir, `chart-then-table-${tone}`));
      const block = page.locator("[data-transcript-viewport] .chat-chart").last();
      await block.scrollIntoViewIfNeeded();
      const plot = block.locator("svg[role=img]");
      await plot.focus();
      await page.keyboard.press("End");
      await block.getByRole("status").waitFor();
      const outside = await block.evaluate((node) => {
        const around = node.getBoundingClientRect();
        return [...node.querySelectorAll("svg[role=img] text, ul li, [role=status]")].map((part) => {
          const box = part.getBoundingClientRect();
          return { text: part.textContent, size: box.height, by: Math.max(0, around.left - box.left, around.top - box.top, box.right - around.right, box.bottom - around.bottom) };
        });
      });
      expect(outside.length).toBeGreaterThan(8);
      for (const part of outside) {
        expect.soft(part.by, `${part.text} leaves the chart`).toBe(0);
        expect.soft(part.size, `${part.text} is readable`).toBeGreaterThanOrEqual(11);
      }
      if (outDir) await page.screenshot({ path: join(outDir, `chart-tooltip-${tone}.png`) });
    } finally { await page.context().close(); }
  }, 90_000);

  // #11817: a long series name gives way to its number, and the tooltip stays
  // over its chart at each end, in a bubble as narrow as a small window's
  it.each([["light", 1440], ["dark", 1440], ["light", 800], ["dark", 800]] as const)("the tooltip keeps its numbers whole and stays inside the chart, %s at %i px", async (tone, width) => {
    const page = await open("sagax", width, { [SKIN_KEY]: tone === "light" ? "daylight" : "claude-dark" });
    try {
      await write(page, "long names");
      const block = page.locator("[data-transcript-viewport] .chat-chart").last();
      await block.scrollIntoViewIfNeeded();
      await block.locator("svg[role=img]").focus();
      if (outDir) mkdirSync(outDir, { recursive: true });
      for (const key of ["Home", "ArrowRight", "ArrowRight", "End"]) {
        await page.keyboard.press(key);
        const tip = await block.getByRole("status").evaluate((node) => {
          const around = node.closest(".chat-chart")!.getBoundingClientRect();
          const box = node.getBoundingClientRect();
          const numbers = [...node.querySelectorAll(".tabular-nums")].map((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return { text: cell.textContent, lines: range.getClientRects().length, right: cell.getBoundingClientRect().right };
          });
          return { outside: Math.max(0, around.left - box.left, box.right - around.right), right: box.right, numbers };
        });
        if (process.env.SAGAX_CHAT_WIDTHS_LOG) console.log(JSON.stringify({ label: `tooltip ${tone} ${width} ${key}`, ...tip }));
        expect.soft(tip.outside, `${key}: the tooltip leaves the chart`).toBe(0);
        expect.soft(tip.numbers).toHaveLength(2);
        for (const number of tip.numbers) {
          expect.soft(number.lines, `${key}: ${number.text} on one line`).toBe(1);
          expect.soft(number.right, `${key}: ${number.text} leaves the tooltip`).toBeLessThanOrEqual(tip.right);
        }
        if (outDir && (key === "Home" || key === "End")) await page.screenshot({ path: join(outDir, `tooltip-${width}-${key}-${tone}.png`) });
      }
    } finally { await page.context().close(); }
  }, 90_000);
});
