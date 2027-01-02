// The conversation under a reader's hand while a reply is written, in the built
// client with a real server and the fake engine, headless:
//   - a reader who takes the scrollbar while the thread glides to its last line
//     stays where they are, even when the glide's last scroll event comes after
//     the grab (#10866);
//   - a reply with a table and a chart keeps its blocks at one size when it is
//     done (#10845);
//   - a click on the thumb keeps the thread following, a press held does not (#10866);
//   - at every text size the thumb is drawn inside what it scrolls (#11362), and
//     a table in full screen fits the window, its two bars within reach (#11527);
//   - the "/" and "@" menus of the message field keep their bar (#11362).
//
// Needs the built client (pnpm exec vite build) and a Chromium for Playwright
// (its own, or SAGAX_CAPTURE_CHROME). Without them it is skipped with a
// notice; SAGAX_UI_E2E=1 makes the missing piece a failure.
// SAGAX_CHAT_SCROLL_OUT names a folder for captures.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../control-omb.ts";
import { INTERFACE_LAYOUT_KEY } from "../../src/lib/interface-layout.ts";
import { SKIN_KEY } from "../../src/lib/skins.ts";
import { completionPatch } from "../../src/lib/onboarding.ts";
import { fixtureApi } from "./preview-fixture.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = process.env.SAGAX_CHAT_SCROLL_DIST || join(root, "dist");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const ready = existsSync(join(dist, "index.html")) && Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!ready && !required) console.log("skipping chat-scroll ui e2e: it needs the built client and a Chromium for Playwright");
const outDir = process.env.SAGAX_CHAT_SCROLL_OUT;
const suite = ready || required ? describe : describe.skip;

const LAYOUTS = ["sagax", "claude", "grok", "dots"] as const;
const words = "The queue moved since this morning and the first answer time holds steady for every team. ";
const table = "| Team | Open | Closed |\n| --- | --- | --- |\n| North | 12 | 30 |\n| South | 8 | 21 |\n| East | 5 | 17 |";
const chart = "```chart\n" + JSON.stringify({ type: "bar", title: "Closed per team", labels: ["North", "South", "East"], series: [{ name: "Closed", values: [30, 21, 17] }] }) + "\n```";
const wide = "| " + Array.from({ length: 14 }, (_, i) => `Column_number_${i}`).join(" | ") + " |\n|" + " --- |".repeat(14) + "\n"
  + Array.from({ length: 100 }, (_, row) => `| ${Array.from({ length: 14 }, (_unused, i) => `value_${row}_${i}`).join(" | ")} |`).join("\n");
const wideCode = ["~~~js", ...Array.from({ length: 15 }, () => "const data = '" + "x".repeat(200) + "'"), "~~~"].join("\n");
const REPLIES = {
  prose: words.repeat(14),
  "table then chart": `${words}\n\n${table}\n\n${words.repeat(3)}\n\n${chart}\n\n${words.repeat(3)}`,
  "chart then table": `${words}\n\n${chart}\n\n${words.repeat(3)}\n\n${table}\n\n${words.repeat(3)}`,
};

suite("the conversation under the reader's hand", () => {
  let fixture: VerificationServer | undefined;
  let browser: Browser | undefined;
  let url = "";
  let botId = "";
  let cli: (...args: string[]) => Promise<any>;
  let api: ReturnType<typeof fixtureApi>;

  /** The fake engine under another script: what the next turns answer. */
  const engine = async (name: string, env: Record<string, string>) => {
    const wrapper = join(fixture!.info.dataDir, `chat-scroll-${name.replaceAll(" ", "-")}.mjs`);
    writeFileSync(wrapper, ["#!/usr/bin/env node",
      ...Object.entries({ FAKE_CLAUDE_TOOL_CALLS: "[]", ...env }).map(([key, value]) => `process.env.${key} = ${JSON.stringify(value)};`),
      `await import(${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-claude-cli.ts")).href)});`,
    ].join("\n"), { mode: 0o700 });
    await api("PATCH", "/api/instances/claude", { cli: wrapper });
  };
  const written = (reply: keyof typeof REPLIES) => engine(reply, { FAKE_CLAUDE_MODE: "voice", FAKE_CLAUDE_TOKEN_MS: "25", FAKE_CLAUDE_VOICE_REPLY: REPLIES[reply] });
  const send = (text: string) => cli("send", "--bot", botId, "--text", text);
  const settled = () => cli("wait", "--bot", botId, "--timeout", "60");

  beforeAll(async () => {
    fixture = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
    url = fixture.info.url;
    api = fixtureApi(url, { headers: { origin: url } });
    cli = (...args) => runControlOmb([...args, "--url", url]) as Promise<any>;
    await engine("history", { FAKE_CLAUDE_REPLY_STATE: join(fixture.info.dataDir, "replies.count"), FAKE_CLAUDE_REPLIES: JSON.stringify([wide, ...Array.from({ length: 6 }, () => words.repeat(6))]) });
    // Enough names for the "@" menu to scroll. Ada comes last: the page opens on her.
    for (const name of ["Bea", "Cleo", "Dina", "Elsa", "Fern", "Gaia", "Hana", "Iris"]) await cli("new-bot", "--name", name);
    botId = (await cli("new-bot", "--name", "Ada")).bot.id;
    const terms = await api("GET", "/api/me/terms");
    if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
    await api("PUT", "/api/config", completionPatch());
    for (let turn = 0; turn < 7; turn += 1) {
      await send(`Question ${turn + 1}.`);
      await settled();
    }
    browser = await chromium.launch({ executablePath, headless: true });
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await fixture?.close();
  }, 60_000);

  const open = async (layout: string, width = 1440, storage: Record<string, string> = {}, height = 900): Promise<Page> => {
    const page = await browser!.newPage({ viewport: { width, height } });
    await page.addInitScript((entries) => { for (const [key, value] of entries) localStorage.setItem(key, value); },
      Object.entries({ [INTERFACE_LAYOUT_KEY]: layout, "omb-language": "en", ...storage }));
    await page.goto(url);
    await page.locator("[data-transcript-viewport] [data-mid]").last().waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForTimeout(1_000);
    return page;
  };

  // First: the turns below push the wide table out of the drawn rows.
  describe.each(["default", "large", "xlarge"])("at the %s text size", (size) => {
    it.each(["light", "dark"] as const)("draws every thumb inside what it scrolls, %s", async (tone) => {
      const page = await open("sagax", 1440, { "sagax.a11y.textSize.v1": size, [SKIN_KEY]: tone === "light" ? "daylight" : "claude-dark" });
      try {
        /** Scroll `target` with the wheel, then how far its thumbs leave it, in px. */
        const outside = async (target: Locator, axes: readonly ("x" | "y")[], label: string) => {
          const box = (await target.boundingBox())!;
          await page.mouse.move(box.x + box.width / 2, Math.min(Math.max(box.y, 0) + 120, 800));
          for (const axis of axes) await page.mouse.wheel(axis === "x" ? 120 : 0, axis === "y" ? (label === "conversation" ? -120 : 120) : 0);
          await page.waitForTimeout(250);
          if (outDir) {
            mkdirSync(outDir, { recursive: true });
            await page.screenshot({ path: join(outDir, `${label}-${size}-${tone}.png`) });
          }
          const found = await target.evaluate((element) => {
            const around = element.getBoundingClientRect();
            return Object.fromEntries([...document.querySelectorAll<HTMLElement>('[data-overlay-scrollbar-part][data-visible="true"]')].map((part) => {
              const rect = part.getBoundingClientRect();
              return [part.dataset.axis!, Math.round(10 * Math.max(0, around.left - rect.left, around.top - rect.top, rect.right - around.right, rect.bottom - around.bottom)) / 10];
            }));
          });
          if (process.env.SAGAX_CHAT_SCROLL_LOG) console.log(JSON.stringify({ size, tone, label, found }));
          expect.soft(Object.keys(found).sort(), label).toEqual([...axes].sort());
          for (const [axis, distance] of Object.entries(found)) expect.soft(distance, `${label} ${axis}`).toBeLessThanOrEqual(0.5);
        };
        await outside(page.locator("[data-transcript-viewport]"), ["y"], "conversation");
        const table = page.locator("[data-table-scroll]").first();
        await table.scrollIntoViewIfNeeded();
        await table.evaluate((element) => element.scrollIntoView({ block: "center" }));
        await page.waitForTimeout(1_200);
        await outside(table, ["x", "y"], "table");
        await page.getByRole("button", { name: "Open the table in full screen" }).first().click();
        const sheet = page.locator("dialog[open] [data-table-scroll]");
        await sheet.waitFor();
        // Far along both ways, where an error of scale is the largest.
        await sheet.evaluate((element) => element.scrollTo(element.scrollWidth / 2, element.scrollHeight / 2));
        await page.waitForTimeout(500);
        await outside(sheet, ["x", "y"], "dialog");
      } finally { await page.close(); }
    }, 60_000);
  });

  // Before the turns below, for the same reason.
  describe.each(["default", "large", "xlarge"])("a table in full screen at the %s text size", (size) => {
    const looks = [["sagax", "light"], ["sagax", "dark"], ["claude", "dark"], ["grok", "light"], ["dots", "dark"]] as const;
    it.each(size === "xlarge" ? looks : looks.slice(0, 2))("fits the window, both bars within reach: %s, %s", async (layout, tone) => {
      const skin = layout === "dots" ? `dots-${tone}` : tone === "light" ? "daylight" : "claude-dark";
      for (const [width, height] of [[390, 844], [768, 900], [1440, 900], [1920, 1080]] as const) {
        const page = await open(layout, width, { "sagax.a11y.textSize.v1": size, [SKIN_KEY]: skin }, height);
        try {
          const label = `${layout} ${tone} ${size} ${width}`;
          // The first reply holds the table: bring its row in, then press the button
          // itself, whether or not its tools are folded at this width.
          const opens = page.locator('button[aria-label="Open the table in full screen"]').first();
          await expect.poll(async () => {
            await page.locator("[data-transcript-viewport]").evaluate((node) => { node.scrollTop = 0; });
            return opens.count();
          }, { timeout: 10_000 }).toBe(1);
          await opens.evaluate((button: HTMLElement) => button.click());
          const sheet = page.locator("dialog[open] [data-table-scroll]");
          await sheet.waitFor();
          await page.waitForTimeout(400);
          /** Whether the middle of a box can be pressed, and how far the box leaves the window. */
          const look = (target: Locator) => target.evaluate((node) => {
            const rect = node.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
            return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, reached: Boolean(hit && node.contains(hit)),
              outside: Math.max(0, -rect.left, -rect.top, rect.right - innerWidth, rect.bottom - innerHeight) };
          });
          const dialog = await look(page.locator("dialog[open]"));
          const close = await look(page.locator("dialog[open] > header button"));
          expect.soft(dialog.outside, `${label}: dialog`).toBeLessThanOrEqual(0.5);
          expect.soft(close, `${label}: Close`).toMatchObject({ outside: 0, reached: true });
          const box = await look(sheet);
          expect.soft(box.outside, `${label}: table`).toBeLessThanOrEqual(0.5);
          const log: Record<string, unknown> = { label, dialog, close };
          for (const axis of ["x", "y"] as const) {
            await page.mouse.move((Math.max(0, box.left) + Math.min(width, box.right)) / 2, (Math.max(0, box.top) + Math.min(height, box.bottom)) / 2);
            await page.mouse.wheel(axis === "x" ? 60 : 0, axis === "y" ? 60 : 0);
            await page.waitForTimeout(250);
            const thumb = await look(page.locator(`[data-overlay-scrollbar-part="${axis}"]`));
            expect.soft(thumb, `${label}: ${axis} bar`).toMatchObject({ outside: 0, reached: true });
            if (outDir && axis === "x") {
              mkdirSync(outDir, { recursive: true });
              await page.screenshot({ path: join(outDir, `fullscreen-${label.replaceAll(" ", "-")}.png`) });
            }
            const at = () => sheet.evaluate((node, way) => way === "x" ? node.scrollLeft : node.scrollTop, axis);
            const before = await at();
            const [x, y] = [(thumb.left + thumb.right) / 2, (thumb.top + thumb.bottom) / 2];
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + (axis === "x" ? 40 : 0), y + (axis === "y" ? 40 : 0), { steps: 4 });
            await page.mouse.up();
            const dragged = await at() - before;
            expect.soft(dragged, `${label}: table scrolled by the ${axis} bar`).toBeGreaterThan(20);
            log[axis] = { thumb, dragged };
          }
          if (process.env.SAGAX_CHAT_SCROLL_LOG) console.log(JSON.stringify(log));
        } finally { await page.close(); }
      }
    }, 90_000);
  });

  // They open above the message field, outside the frame that clips it in width.
  describe.each([["/", "Composer commands"], ["@", "Tag a bot"]] as const)("the %s menu of the message field", (key, name) => {
    it.each([...LAYOUTS.flatMap((layout) => [[layout, 1440, "default"], [layout, 1440, "xlarge"]] as const), ["sagax", 390, "default"]] as const)("keeps a bar that scrolls it: %s, %i px, %s", async (layout, width, size) => {
      const page = await open(layout, width, { "sagax.a11y.textSize.v1": size });
      try {
        await page.locator("[data-composer-dock] textarea:visible").click();
        await page.keyboard.type(key);
        const menu = page.getByRole("listbox", { name });
        await menu.waitFor();
        await page.waitForTimeout(500);
        const box = (await menu.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 40);
        const bar = page.locator('[data-overlay-scrollbar-part="y"][data-visible="true"]');
        await bar.waitFor({ timeout: 2_000 });
        // At its two ends the bar sits 2 px inside the menu's own edges, in the page's zoom.
        const edge = 2 * (size === "xlarge" ? await page.evaluate(() => document.body.currentCSSZoom ?? 1) : 1);
        const at = async (top: number) => {
          await menu.evaluate((node, to) => { node.scrollTop = to; }, top);
          await page.waitForTimeout(150);
          return (await bar.boundingBox())!;
        };
        const last = await at(1e6);
        const first = await at(0);
        if (process.env.SAGAX_CHAT_SCROLL_LOG) console.log(JSON.stringify({ key, layout, width, size, box, first, last }));
        expect.soft(first.x + first.width, "right").toBeCloseTo(box.x + box.width - edge, 0);
        expect.soft(first.y, "top").toBeCloseTo(box.y + edge, 0);
        expect.soft(last.y + last.height, "bottom").toBeCloseTo(box.y + box.height - edge, 0);
        if (outDir) {
          mkdirSync(outDir, { recursive: true });
          await page.screenshot({ path: join(outDir, `menu-${key === "/" ? "slash" : "mention"}-${layout}-${width}-${size}.png`) });
        }
        const [x, y] = [first.x + first.width / 2, first.y + first.height / 2];
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + 40, { steps: 4 });
        await page.mouse.up();
        expect(await menu.evaluate((node) => node.scrollTop), "scrolled by the bar").toBeGreaterThan(20);
      } finally { await page.close(); }
    }, 60_000);
  });

  describe.each(LAYOUTS)("in the %s layout", (layout) => {
    it("holds Page Up during a reply and follows the growing tail again on End", async () => {
      await written("prose");
      const page = await open(layout);
      try {
        await send("Continue the report.");
        const live = page.locator("[data-live-reply]");
        await live.waitFor({ timeout: 30_000 });
        const pane = page.locator("[data-transcript-viewport]");
        await pane.evaluate((el) => { el.tabIndex = 0; el.focus({ preventScroll: true }); });
        await page.keyboard.press("PageUp");
        // A pill on its way out stays for its fade, inert: it is already gone for the reader.
        const pill = page.locator("[data-jump-pill]:not([inert])");
        await pill.waitFor();
        await page.waitForTimeout(500);
        const held = await pane.evaluate((el) => [el.scrollTop, el.scrollHeight]);
        await expect.poll(() => pane.evaluate((el) => el.scrollHeight)).toBeGreaterThan(held[1]!);
        expect(await pane.evaluate((el) => el.scrollTop)).toBe(held[0]);
        expect(await live.isVisible()).toBe(true);
        // Follow must resume on the key itself, before Chrome finishes
        // scrolling to a position that another line can already have passed.
        await page.keyboard.press("End");
        const resumed = await pill.count() === 0;
        await settled();
        await expect.poll(() => pane.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(4);
        expect(resumed).toBe(true);
        expect(await pill.count()).toBe(0);
      } finally { await page.close(); }
    }, 60_000);

    it("leaves a reader who takes the bar in the last pixel of the glide", async () => {
      await written("prose");
      const page = await open(layout);
      try {
        // The grab falls between the glide's last step and the scroll event of that step.
        await page.evaluate(() => {
          const pane = document.querySelector<HTMLElement>("[data-transcript-viewport]")!;
          const seen = { grabbed: null as number | null };
          (window as unknown as { seen: typeof seen }).seen = seen;
          let told = pane.scrollTop;
          pane.addEventListener("scroll", () => { told = pane.scrollTop; }, { capture: true });
          const look = () => {
            const top = pane.scrollTop;
            if (document.querySelector("[data-live-reply]") && top > told && pane.scrollHeight - pane.clientHeight - top < 1) {
              const box = pane.getBoundingClientRect();
              pane.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: box.left + pane.clientWidth + 1, clientY: box.top + 200 }));
              seen.grabbed = top;
            } else requestAnimationFrame(() => setTimeout(look));
          };
          look();
        });
        await send("Write it.");
        await page.waitForFunction(() => (window as unknown as { seen: { grabbed: number | null } }).seen.grabbed !== null, undefined, { timeout: 30_000 });
        await settled();
        await page.waitForTimeout(500);
        const { moved, below } = await page.evaluate(() => {
          const pane = document.querySelector<HTMLElement>("[data-transcript-viewport]")!;
          return { moved: pane.scrollTop - (window as unknown as { seen: { grabbed: number } }).seen.grabbed, below: pane.scrollHeight - pane.clientHeight - pane.scrollTop };
        });
        expect(below, "the reply went on below the reader").toBeGreaterThan(40);
        expect(Math.abs(moved)).toBeLessThanOrEqual(1);
      } finally { await page.close(); }
    }, 60_000);

    it("leaves a reader who holds the drawn thumb while the reply is written", async () => {
      await written("prose");
      const page = await open(layout);
      try {
        const pane = (await page.locator("[data-transcript-viewport]").boundingBox())!;
        await send("Write it again.");
        await page.locator("[data-live-reply]").waitFor({ timeout: 30_000 });
        await page.mouse.move(pane.x + pane.width - 7, pane.y + pane.height / 2);
        const thumb = page.locator('[data-overlay-scrollbar-part="y"][data-visible="true"]');
        await thumb.waitFor();
        const box = (await thumb.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        const held = await page.locator("[data-transcript-viewport]").evaluate((node) => node.scrollTop);
        await settled();
        await page.waitForTimeout(500);
        expect(Math.abs(await page.locator("[data-transcript-viewport]").evaluate((node) => node.scrollTop) - held)).toBeLessThanOrEqual(1);
        // Back to the end by their own hand: the thread follows again.
        await page.mouse.move(box.x, pane.y + pane.height - 1, { steps: 4 });
        await page.mouse.up();
        await page.waitForTimeout(300);
        await send("And again.");
        await settled();
        await page.waitForTimeout(500);
        expect(await page.locator("[data-transcript-viewport]").evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThanOrEqual(4);
      } finally { await page.close(); }
    }, 90_000);

    it.each([["a click on", true], ["a press held on", false]] as const)("%s the drawn thumb while the reply is written: follows again, %s", async (_press, follows) => {
      await engine("prose quickly", { FAKE_CLAUDE_MODE: "voice", FAKE_CLAUDE_TOKEN_MS: "10", FAKE_CLAUDE_VOICE_REPLY: words.repeat(30) });
      const page = await open(layout);
      try {
        const viewport = page.locator("[data-transcript-viewport]");
        const pane = (await viewport.boundingBox())!;
        await send("Write a long one.");
        await page.locator("[data-live-reply]").waitFor({ timeout: 30_000 });
        await page.mouse.move(pane.x + pane.width - 7, pane.y + pane.height / 2);
        const thumb = page.locator('[data-overlay-scrollbar-part="y"][data-visible="true"]');
        await thumb.waitFor();
        const box = (await thumb.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        // The reply grows under the press: at its release the thread is no longer at its end.
        await viewport.evaluate((node) => {
          const press = { top: 0, grewAfter: null as number | null };
          (window as unknown as { press: typeof press }).press = press;
          document.querySelector('[data-overlay-scrollbar-part="y"]')!.addEventListener("pointerdown", () => {
            const [took, height] = [performance.now(), node.scrollHeight];
            press.top = node.scrollTop;
            const look = () => {
              if (node.scrollHeight > height + 8) press.grewAfter = performance.now() - took;
              else requestAnimationFrame(look);
            };
            look();
          });
        });
        await page.mouse.down();
        await page.waitForFunction(() => (window as unknown as { press: { grewAfter: number | null } }).press.grewAfter !== null, undefined, { timeout: 10_000 });
        if (!follows) await page.waitForTimeout(900);
        await page.mouse.up();
        expect(await page.locator("[data-live-reply]").count(), "the reply is still being written").toBe(1);
        await settled();
        await page.waitForTimeout(700);
        const { moved, below, grewAfter } = await viewport.evaluate((node) => {
          const { press } = window as unknown as { press: { top: number; grewAfter: number } };
          return { moved: node.scrollTop - press.top, below: node.scrollHeight - node.clientHeight - node.scrollTop, grewAfter: press.grewAfter };
        });
        if (process.env.SAGAX_CHAT_SCROLL_LOG) console.log(JSON.stringify({ layout, follows, moved, below, grewAfter }));
        if (follows) expect(below).toBeLessThanOrEqual(4);
        else {
          expect(Math.abs(moved)).toBeLessThanOrEqual(1);
          expect(below).toBeGreaterThan(40);
        }
      } finally { await page.close(); }
    }, 90_000);

    it.each(["table then chart", "chart then table"] as const)("keeps the blocks of a reply still when it is done: %s", async (reply) => {
      await written(reply);
      const page = await open(layout);
      try {
        await page.evaluate(() => {
          const frames: { live: boolean; height: number; widths: number[] }[] = [];
          (window as unknown as { frames: typeof frames }).frames = frames;
          let seen = false;
          const look = () => {
            const live = document.querySelector("[data-live-reply] [data-chat-bubble]");
            seen ||= Boolean(live);
            const bubble = live ?? (seen ? [...document.querySelectorAll("[data-transcript-viewport] [data-chat-bubble]")].at(-1) : null);
            if (bubble) frames.push({
              live: Boolean(live), height: bubble.getBoundingClientRect().height,
              widths: [...bubble.querySelectorAll(".chat-md > *")].map((block) => Math.round(block.getBoundingClientRect().width)),
            });
            requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        });
        await send("Show the numbers.");
        await page.locator("[data-live-reply]").waitFor({ timeout: 30_000 });
        await settled();
        await page.locator("[data-live-reply]").waitFor({ state: "detached", timeout: 30_000 });
        await page.waitForTimeout(800);
        const frames = await page.evaluate(() => (window as unknown as { frames: { live: boolean; height: number; widths: number[] }[] }).frames);
        const last = frames.filter((frame) => frame.live).at(-1)!;
        const done = frames.filter((frame) => !frame.live);
        if (process.env.SAGAX_CHAT_SCROLL_LOG) {
          const chartWidths = [...new Set(frames.map((frame) => frame.widths.join(",")))];
          console.log(JSON.stringify({ layout, reply, live: last, settled: done.at(-1), steps: chartWidths }));
        }
        expect(done.at(-1)!.widths).toEqual(last.widths);
        expect(Math.max(...done.map((frame) => Math.abs(frame.height - last.height)))).toBeLessThanOrEqual(1);
      } finally { await page.close(); }
    }, 90_000);
  });

  describe("wide code in the last reply", () => {
    beforeAll(async () => {
      await engine("code", { FAKE_CLAUDE_REPLIES: JSON.stringify([wideCode]), FAKE_CLAUDE_REPLY_STATE: join(fixture!.info.dataDir, "code.count") });
      await send("Show a code example.");
      await settled();
    }, 90_000);

    it.each(LAYOUTS)("keeps the code scrollbar above the composer in %s (#11629)", async (layout) => {
      for (const width of [390, 768, 1440]) {
        const page = await open(layout, width);
        try {
          const fence = page.locator("[data-code-block] .code-fence").first();
          await fence.evaluate(node => node.scrollIntoView({ block: "center" }));
          await page.waitForTimeout(500);
          await fence.evaluate(node => {
            const pane = node.closest("[data-transcript-viewport]")!;
            const field = document.querySelector("[data-composer-box]")!.getBoundingClientRect();
            pane.scrollTop += node.getBoundingClientRect().bottom - field.top - 50;
          });
          await page.waitForTimeout(300);
          const box = (await fence.boundingBox())!;
          const field = (await page.locator("[data-composer-box]").boundingBox())!;
          expect(box.y + box.height).toBeGreaterThan(field.y);
          await fence.evaluate(node => {
            node.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaX: 90 }));
            node.scrollLeft = 90;
          });
          expect(await fence.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
          const thumb = page.locator('[data-overlay-scrollbar-part="x"][data-visible="true"]');
          await thumb.waitFor({ timeout: 2_000 });
          const bar = (await thumb.boundingBox())!;
          expect(bar.y).toBeGreaterThanOrEqual(box.y);
          expect(bar.y + bar.height).toBeLessThanOrEqual(field.y);
        } finally { await page.close(); }
      }
    }, 90_000);
  });
});
