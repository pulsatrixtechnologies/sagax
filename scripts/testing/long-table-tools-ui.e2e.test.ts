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
const reply = "| Ticket | Owner |\n| --- | --- |\n" + Array.from({ length: ROWS }, (_unused, index) =>
  `| [Ticket ${index + 1}](https://example.com/${index + 1}) | acme ${index + 1} |`).join("\n");

/** The band the tools float over, under the column titles: what lies beneath
 * them there, and whether every row below the band takes a press. */
function measure(table: HTMLElement) {
  const tools = table.querySelector("[data-block-tools]")!;
  const head = table.querySelector("thead th")!.getBoundingClientRect();
  const box = table.querySelector("[data-table-scroll]")!.getBoundingClientRect();
  const toolsBottom = Math.max(...[...tools.querySelectorAll(":is(button, label, [data-block-label])")]
    .map((chip) => chip.getBoundingClientRect()).filter((rect) => rect.width > 0).map((rect) => rect.bottom));
  const beneath = new Set<string>();
  for (let y = head.bottom + 2; y < toolsBottom; y += 4) {
    for (let x = box.left + 4; x < box.right - 4; x += 12) {
      const under = document.elementsFromPoint(x, y).find((element) => !tools.contains(element));
      const row = under?.closest("tbody tr");
      if (row) beneath.add(row.textContent!);
    }
  }
  const title = table.querySelector<HTMLElement>("[data-block-title]");
  const painted = title ? parseFloat(getComputedStyle(title, "::after").height) : NaN;
  // The opaque room under the titles. A row that crosses its bottom leaves a
  // fragment in view: the link underline, or the row rule (#11005).
  const bandBottom = head.bottom + (Number.isFinite(painted) ? painted : 0);
  const sticking = [...table.querySelectorAll("tbody tr")].filter((row) => {
    const rect = row.getBoundingClientRect();
    // One pixel is the shared collapsed rule, counted in both rows. A real
    // fragment (the link underline, the rest of the row) is taller.
    return rect.height > 0 && rect.top < bandBottom - 0.5 && rect.bottom > bandBottom + 0.5;
  }).map((row) => (row.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40));
  const below = [...table.querySelectorAll("tbody a")].filter((link) => {
    const rect = link.getBoundingClientRect();
    return rect.top >= bandBottom - 0.5 && rect.bottom < Math.min(box.bottom, innerHeight);
  });
  return {
    below: below.length,
    beneath: [...beneath],
    blocked: below.filter((link) => {
      const rect = link.getBoundingClientRect();
      return !link.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }).map((link) => link.textContent),
    toolsBottom,
    bandBottom,
    sticking,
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
      box.scrollTop = value;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, top);
  };
  const check = async (label: string) => {
    for (const top of [0, 1, 580, 600, 614, 615, 616, 100_000]) {
      await scrollTo(top);
      const state = await table().evaluate(measure);
      if (outDir) {
        mkdirSync(outDir, { recursive: true });
        await table().screenshot({ path: join(outDir, `${label}-${top}.png`) });
      }
      expect(state.below, `${label} at ${top}`).toBeGreaterThan(3);
      expect(state.beneath, `${label} at ${top}`).toEqual([]);
      expect(state.blocked, `${label} at ${top}`).toEqual([]);
      expect(state.sticking, `${label} at ${top}`).toEqual([]);
    }
  };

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
    // The link itself can fit below the tools while its row is still cut.
    await scrollTo(580);
    const cut = table().getByRole("link", { name: "Ticket 15", exact: true });
    await cut.focus();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect((await cut.boundingBox())!.y).toBeGreaterThanOrEqual((await table().evaluate(measure)).bandBottom - 0.5);
    // a link reached from the keyboard, going up, stops below the tools
    await scrollTo(100_000);
    const link = table().getByRole("link", { name: "Ticket 20", exact: true });
    await link.focus();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const state = await table().evaluate(measure);
    expect(state.sticking).toEqual([]);
    expect((await link.boundingBox())!.y).toBeGreaterThanOrEqual(state.bandBottom - 0.5);
  }, 60_000);
});
