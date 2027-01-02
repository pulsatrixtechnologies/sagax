// A message table past 80 rows scrolls in its own box. In a layout that opens
// the tools over the content, tools held open keep their room after
// that scroll too: no row, and no link, ever sits under them. The built
// client, a real server with the fake engine, a headless Chromium.
//
// Needs the built client (pnpm exec vite build) and a Chromium for Playwright
// (its own, or SAGAX_CAPTURE_CHROME). Without them it is skipped with a
// notice; SAGAX_UI_E2E=1 makes the missing piece a failure.
// SAGAX_LONG_TABLE_OUT names a folder for captures.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../control-omb.ts";
import { INTERFACE_LAYOUT_KEY } from "../../src/lib/interface-layout.ts";
import { completionPatch } from "../../src/lib/onboarding.ts";
import { fixtureApi } from "./preview-fixture.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = join(root, "dist");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const ready = existsSync(join(dist, "index.html")) && Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!ready && !required) console.log("skipping long-table-tools ui e2e: it needs the built client and a Chromium for Playwright");
const outDir = process.env.SAGAX_LONG_TABLE_OUT;

const ROWS = 100;
/** The room the held-open tools keep under the titles, in styles.css. */
const ROOM = 38;
const note = "acme note about an invented repair waiting for a part before the request can close ".repeat(6);
const reply = "| Ticket | Owner |\n| --- | --- |\n" + Array.from({ length: ROWS }, (_unused, index) =>
  `| [Ticket ${index + 1}](https://example.com/${index + 1}) | ${index === 4 ? note : `acme ${index + 1}`} |`).join("\n");

/** The room the tools float over, under the column titles: what lies beneath
 * them there, how far below the titles the rows come into view, and whether
 * every link and button below that room takes a press. */
function measure(table: HTMLElement, room: number) {
  const tools = table.querySelector("[data-block-tools]")!;
  const head = table.querySelector("thead th")!.getBoundingClientRect();
  const box = table.querySelector("[data-table-scroll]")!.getBoundingClientRect();
  const toolsBottom = Math.max(...[...tools.querySelectorAll(":is(button, label, [data-block-label])")]
    .map((chip) => chip.getBoundingClientRect()).filter((rect) => rect.width > 0).map((rect) => rect.bottom));
  const rowAt = (x: number, y: number) => document.elementsFromPoint(x, y)
    .find((element) => !tools.contains(element) && table.contains(element))?.closest("tbody tr");
  const beneath = new Set<string>();
  for (let y = head.bottom + 2; y < toolsBottom; y += 4) {
    for (let x = box.left + 4; x < box.right - 4; x += 12) {
      const row = rowAt(x, y);
      if (row) beneath.add(row.textContent!);
    }
  }
  let rowsFrom = 0;
  while (rowsFrom < 300 && !rowAt(box.left + 4, head.bottom + rowsFrom + 0.5)) rowsFrom += 1;
  const below = [...table.querySelectorAll("tbody :is(a, button)")].filter((target) => {
    const rect = target.getBoundingClientRect();
    return rect.top >= head.bottom + room - 0.5 && rect.bottom < Math.min(box.bottom, innerHeight);
  });
  return {
    below: below.length,
    beneath: [...beneath],
    blocked: below.filter((target) => {
      const rect = target.getBoundingClientRect();
      return !target.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }).map((target) => target.textContent),
    toolsBottom,
    rowsFrom,
  };
}

const suite = ready || required ? describe : describe.skip;

suite("a long message table keeps its rows clear of the tools held open", () => {
  let fixture: VerificationServer | undefined;
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    fixture = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
    const url = fixture.info.url;
    const api = fixtureApi(url, { headers: { origin: url } });
    const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
    const wrapper = join(fixture.info.dataDir, "long-table-claude.mjs");
    writeFileSync(wrapper, ["#!/usr/bin/env node",
      `process.env.FAKE_CLAUDE_REPLIES = ${JSON.stringify(JSON.stringify([reply]))};`,
      `await import(${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-claude-cli.ts")).href)});`,
    ].join("\n"), { mode: 0o700 });
    await api("PATCH", "/api/instances/claude", { cli: wrapper });
    const { bot } = await cli("new-bot", "--name", "Ada");
    const terms = await api("GET", "/api/me/terms");
    if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
    await api("PUT", "/api/config", completionPatch());
    await cli("send", "--bot", bot.id, "--text", "List the tickets.");
    await cli("wait", "--bot", bot.id, "--timeout", "60");
    browser = await chromium.launch({ executablePath, headless: true });
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.addInitScript(([key]) => {
      localStorage.setItem(key!, "grok");
      localStorage.setItem("omb-language", "en");
    }, [INTERFACE_LAYOUT_KEY]);
    await page.goto(url);
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await fixture?.close();
  }, 60_000);

  const table = () => page.locator('[data-reveal-tools="table"]').first();
  const scrollTo = async (top: number) => {
    await table().locator("[data-table-scroll]").evaluate(async (box, value) => {
      // Entering Customize moves the conversation: bring the titles back in view.
      box.scrollIntoView({ block: "center" });
      box.scrollTop = value;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, top);
  };
  const look = () => table().evaluate(measure, ROOM);
  const capture = async (label: string) => {
    if (!outDir) return;
    mkdirSync(outDir, { recursive: true });
    await table().screenshot({ path: join(outDir, `${label}.png`) });
  };
  /** The colors met going down across the bottom edge of the first title,
   * left of its text: the title, its line, then what follows. */
  const titleEdge = async () => {
    const title = (await table().locator("thead th").first().boundingBox())!;
    const strip = await page.screenshot({
      clip: { x: Math.round(title.x) + 4, y: Math.round(title.y + title.height) - 4, width: 1, height: 9 },
    });
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const colors: string[] = [];
      for (let y = 0; y < image.height; y += 1) {
        const color = [...context.getImageData(0, y, 1, 1).data].join();
        if (color !== colors.at(-1)) colors.push(color);
      }
      return colors;
    }, strip.toString("base64"));
  };
  const check = async (label: string) => {
    for (const top of [0, 1, 200, 580, 600, 614, 615, 616, 100_000]) {
      await scrollTo(top);
      const state = await look();
      await capture(`${label}-${top}`);
      expect.soft(state.below, `${label} at ${top}`).toBeGreaterThan(3);
      expect.soft(state.beneath, `${label} at ${top}`).toEqual([]);
      expect.soft(state.blocked, `${label} at ${top}`).toEqual([]);
      // The room never grows: a row partly past it stays in view.
      expect.soft(Math.abs(state.rowsFrom - ROOM), `${label} at ${top}: rows from ${state.rowsFrom}`).toBeLessThanOrEqual(1);
      expect.soft(await titleEdge(), `${label} at ${top}: the line under the titles`).toHaveLength(3);
    }
  };

  it("keeps pointer focus quiet when a key makes the scroll box focus-visible", async () => {
    await table().waitFor({ timeout: 30_000 });
    const box = table().locator("[data-table-scroll]");
    for (const key of ["PageDown", "Space", "End", "Escape"]) {
      await scrollTo(0);
      await box.locator("tbody td").nth(1).click();
      await page.keyboard.press(key);
      expect.soft(await box.evaluate(node => [
        node === document.activeElement, node.hasAttribute("data-pointer-focus"),
        getComputedStyle(node).outlineStyle,
      ]), key).toEqual([true, true, "none"]);
      expect.soft(await table().evaluate(node => getComputedStyle(node, "::after").outlineStyle), key).toBe("none");
      await box.blur();
    }
  }, 60_000);

  it("draws one frame for keyboard focus in high contrast too", async () => {
    await table().waitFor({ timeout: 30_000 });
    const box = table().locator("[data-table-scroll]");
    await page.evaluate(() => { document.documentElement.dataset.contrast = "high"; });
    try {
      await box.focus();
      await page.keyboard.press("ArrowDown");
      expect(await box.evaluate(node => getComputedStyle(node).outlineStyle)).toBe("none");
      expect(await table().evaluate(node => getComputedStyle(node, "::after").outlineStyle)).toBe("solid");
    } finally {
      await page.evaluate(() => { delete document.documentElement.dataset.contrast; });
      await box.blur();
    }
  }, 60_000);

  it("draws keyboard focus inside the whole table frame", async () => {
    await table().waitFor({ timeout: 30_000 });
    const box = table().locator("[data-table-scroll]");
    await box.locator("th button").first().focus();
    await page.keyboard.press("Shift+Tab");
    expect(await box.evaluate(node => node.matches(":focus-visible"))).toBe(true);
    expect(await box.evaluate(node => getComputedStyle(node).outlineStyle)).toBe("none");
    expect(await table().evaluate(node => {
      const ring = getComputedStyle(node, "::after");
      const obstacles = node.querySelectorAll("th, [data-table-more]");
      return ring.position === "absolute" && ring.pointerEvents === "none"
        && Array.from(obstacles).every(part => Number(ring.zIndex) > (parseInt(getComputedStyle(part).zIndex) || 0))
        && ring.outlineStyle === "solid" && parseFloat(ring.outlineWidth) > 0
        && parseFloat(ring.outlineOffset) <= -parseFloat(ring.outlineWidth);
    })).toBe(true);
  }, 60_000);

  it("keeps links clear of sticky titles with tools closed (#11269)", async () => {
    await table().waitFor({ timeout: 30_000 });
    const box = table().locator("[data-table-scroll]");
    await scrollTo(100_000);
    await box.getByRole("link", { name: "Ticket 60", exact: true }).focus();
    for (let step = 0; step < 25; step += 1) {
      await page.keyboard.press("Shift+Tab");
      const gap = await box.evaluate((element) =>
        document.activeElement!.getBoundingClientRect().top - element.querySelector("th")!.getBoundingClientRect().bottom);
      expect(gap).toBeGreaterThanOrEqual(0);
    }
    await box.focus();
    await scrollTo(1500);
    await page.keyboard.press("Tab");
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await page.evaluate(() => document.activeElement!.closest("th")?.textContent)).toBe("Ticket");
    expect(await box.evaluate((element) => element.scrollTop)).toBe(1500);
  }, 60_000);

  it("after scrolling with a tool focused from the keyboard", async () => {
    await table().waitFor({ timeout: 30_000 });
    await table().getByRole("button", { name: "Copy as CSV" }).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    expect(await table().getAttribute("data-tools-pinned")).toBe("");
    await check("pinned");
  }, 60_000);

  it("after scrolling a filtered table", async () => {
    const filter = table().getByRole("searchbox");
    await filter.fill("acme");
    await filter.blur();
    await page.mouse.move(0, 0);
    expect(await table().getAttribute("data-filtered")).toBe("");
    await check("filtered");
    // A link reached from the keyboard, going up, stops below the tools.
    await scrollTo(100_000);
    await table().getByRole("link", { name: "Ticket 60", exact: true }).focus();
    for (let step = 0; step < 40; step += 1) {
      await page.keyboard.press("Shift+Tab");
      const { toolsBottom } = await look();
      const link = await page.evaluate(() => {
        const { top } = document.activeElement!.getBoundingClientRect();
        return { top, name: document.activeElement!.textContent };
      });
      expect(link.top, link.name!).toBeGreaterThanOrEqual(toolsBottom - 0.5);
    }
  }, 60_000);

  it("stays where it is when a column title takes the keyboard focus", async () => {
    expect(await table().getAttribute("data-filtered")).toBe("");
    const box = table().locator("[data-table-scroll]");
    await box.focus();
    await scrollTo(1500);
    const positions: number[] = [];
    for (const title of ["Ticket", "Owner"]) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement!.closest("th")?.textContent)).toBe(title);
      // The scroll a focus asks for lands with the next frames.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      positions.push(await box.evaluate((element) => element.scrollTop));
    }
    expect(positions).toEqual([1500, 1500]);
  }, 60_000);

  it("stays exactly as it was in Customize mode", async () => {
    const seen = async () => {
      const rows: unknown[] = [];
      for (const top of [0, 580, 600]) {
        await scrollTo(top);
        rows.push((await look()).rowsFrom);
      }
      return rows;
    };
    const before = await seen();
    await table().getByRole("button", { name: "Copy as CSV" }).click({ button: "right" });
    await page.locator("[data-ui-customize-menu] [data-ui-customize-menu-action]").click();
    await table().locator("[data-ui-edit]").first().waitFor({ state: "attached" });
    expect(await table().getAttribute("data-filtered")).toBe("");
    expect(await seen()).toEqual(before);
    await capture("customize");
  }, 60_000);
});
