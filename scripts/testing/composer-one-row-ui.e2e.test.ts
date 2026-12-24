// The compact message bar holds one row from 35rem of box (M-20261220-048) and
// keeps the model choice in it (M-20261222-080, #10143): the model's name is
// cut, then the chip is its icon. Under 35rem the chip folds into + and the bar
// wraps as any one-line box does, so a draft never becomes a narrow column.
// happy-dom has no layout, so the real Composer is swept from
// 380 to 900 px of box in a headless browser, with the usage pill, a very long
// model name, a long draft and dictation.
//
// Needs a Chromium for Playwright: SAGAX_CAPTURE_CHROME (a chrome-headless-shell
// or Chrome binary), then the Chrome for Testing the other UI checks install
// under the shared tools directory (the throwaway test home has no Playwright
// cache), then ensureUiBrowser()'s download. Without one it is skipped with
// a notice; SAGAX_UI_E2E=1 makes the missing browser a failure.
// SAGAX_COMPOSER_ONE_ROW_OUT keeps captures of the named widths.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../server/testing/cleanup.ts";
import { ensureUiBrowser, installedChrome } from "./control-omb-ui.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const executablePath = process.env.SAGAX_CAPTURE_CHROME || installedChrome() || (() => {
  try { const cached = chromium.executablePath(); return existsSync(cached) ? cached : ""; } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping composer-one-row ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;
const outDir = process.env.SAGAX_COMPOSER_ONE_ROW_OUT ? resolve(root, process.env.SAGAX_COMPOSER_ONE_ROW_OUT) : "";

const FIELD = "[data-composer-box] textarea:not([aria-hidden])";
const LONG_NAME = "Qwen3 Coder 30B A3B Instruct MLX 8-bit (local, long context)";
const LONG_DRAFT = "Close the printer ticket once the test is confirmed, then follow up on the three tickets that still wait for a part, and schedule the update of the front desk computer for tomorrow morning.";
/** Box widths captured, and always swept. */
const CAPTURED = [380, 480, 559, 560, 582, 606, 651, 700, 870, 900];
const SWEPT = [...new Set([...Array.from({ length: 261 }, (_, i) => 380 + i * 2), ...CAPTURED])].sort((a, b) => a - b);

type Chip = "folded" | "icon" | "cut" | "full";
interface Read {
  inner: number;
  chip: Chip;
  nameWidth: number;
  /** Controls not level with the others: a second row. */
  offRow: string[];
  /** The controls after the field sit on their own line under it. */
  below: boolean;
  outside: string[];
  overlaps: string[];
  boxHeight: number;
  ringShown: boolean;
  wordsClipped: boolean;
  accessibleName: string;
  title: string;
  fieldWidth: number;
}

/** Runs in the page: one frame's reading of the drawn bar. */
const read = (): Omit<Read, "inner"> & { inner: number } => {
  const box = document.querySelector<HTMLElement>("[data-composer-box]")!;
  const row = box.querySelector<HTMLElement>("[data-composer-row]")!;
  const style = getComputedStyle(box);
  const seen = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1 && getComputedStyle(element).visibility !== "hidden" && !element.closest("[inert]");
  };
  const name = (element: Element) => (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40);
  const buttons = [...row.querySelectorAll("button")].filter(seen);
  const field = row.querySelector<HTMLElement>(":scope > .order-first")!.getBoundingClientRect();
  const boxRect = box.getBoundingClientRect();
  const middles = buttons.map((button) => { const rect = button.getBoundingClientRect(); return rect.top + rect.height / 2; });
  // one row: every control level with the lowest (the row is end-aligned), and beside the field
  const level = Math.max(...middles);
  const offRow = buttons.filter((_, i) => Math.abs(middles[i]! - level) > 4 || middles[i]! < field.top - 2 || middles[i]! > field.bottom + 2).map(name);
  const outside = buttons.filter((button) => { const rect = button.getBoundingClientRect(); return rect.right > boxRect.right + 0.5 || rect.left < boxRect.left - 0.5; }).map(name);
  const overlaps: string[] = [];
  const rects = [...buttons.map((button) => ({ n: name(button), r: button.getBoundingClientRect() })), { n: "field", r: field }];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i]!.r, b = rects[j]!.r;
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps.push(`${rects[i]!.n} / ${rects[j]!.n}`);
  }
  const chip = row.querySelector<HTMLElement>("[data-composer-model-chip] button");
  const label = chip?.querySelector<HTMLElement>(":scope > .truncate") ?? null;
  const icon = chip?.closest("[data-chip-fit='icon']");
  const state: Chip = !chip || !seen(chip) ? "folded" : icon ? "icon" : label!.scrollWidth > label!.clientWidth ? "cut" : "full";
  const ring = row.querySelector<HTMLElement>('[data-composer-meter="context"] button');
  const words = row.querySelector<HTMLElement>("[data-meter-words]");
  // the field takes the line, the controls after it sit wholly under it
  const band = buttons.filter((button) => button.getBoundingClientRect().left >= field.right - 1 || button.getBoundingClientRect().top >= field.bottom - 1);
  const below = band.length > 0 && band.every((button) => button.getBoundingClientRect().top >= field.bottom - 1);
  return {
    inner: box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    chip: state,
    nameWidth: label && state !== "folded" && state !== "icon" ? label.getBoundingClientRect().width : 0,
    offRow,
    below,
    outside,
    overlaps,
    boxHeight: boxRect.height,
    ringShown: Boolean(ring && seen(ring) && ring.getBoundingClientRect().width >= 28),
    // the words are whole or gone, never cut
    wordsClipped: Boolean(words && seen(words) && words.scrollWidth > words.clientWidth + 1),
    accessibleName: state === "folded" ? "" : (chip!.textContent ?? "").trim(),
    title: chip?.getAttribute("title") ?? "",
    fieldWidth: field.width,
  };
};

suite("the compact message bar by width", () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "composer-one-row-e2e-"));
  let gallery: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let base = "";

  beforeAll(async () => {
    gallery = await createServer({ root, configFile: join(root, "vite.gallery.config.ts"), cacheDir, logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
    await gallery.listen();
    const address = gallery.httpServer!.address();
    const port = typeof address === "object" && address ? address.port : 0;
    base = `http://127.0.0.1:${port}/src/gallery/composer-one-row.html?lang=en`;
    // the Chrome for Testing the other UI checks use (the test home has no Playwright cache)
    const chrome = executablePath || (await ensureUiBrowser()).chrome;
    browser = await chromium.launch({ headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"], ...(chrome ? { executablePath: chrome } : {}) });
    // a throwaway load: Vite optimizes dependencies on the first visit
    const warm = await browser.newPage();
    warm.setDefaultTimeout(300_000);
    await warm.goto(base, { waitUntil: "load" });
    await warm.waitForSelector(FIELD).catch(async () => {
      await warm.goto(base, { waitUntil: "load" });
      await warm.waitForSelector(FIELD);
    });
    await warm.close();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await gallery?.close();
    await removeTempDir(cacheDir);
  }, 120_000);

  async function open(query: string, skin = "pulsatrix-light"): Promise<{ page: Page; offset: number; close: () => Promise<void> }> {
    const context = await browser!.newContext({ viewport: { width: 1100, height: 360 }, deviceScaleFactor: 2, permissions: ["microphone"], reducedMotion: "reduce" });
    context.setDefaultTimeout(120_000);
    const page = await context.newPage();
    await page.goto(`${base}&skin=${skin}&${query}`, { waitUntil: "load" });
    await page.waitForSelector(FIELD);
    // the plan read lands after the box: the plan is in the ring's name once it did
    await page.waitForFunction(() => document.querySelector('[data-composer-meter-half="context"]')?.getAttribute("aria-label")?.includes("Weekly"));
    await page.evaluate(() => document.fonts.ready);
    // the sweep runs in the page: one round trip, not one per width
    await page.evaluate(`window.__readOneRow = ${read.toString()}`);
    const inner = (await page.evaluate(read)).inner;
    return { page, offset: 900 - inner, close: () => context.close() };
  }

  /** Resizes the frame to each box width in turn and reads the bar once it is
   * laid out and its observers have run: four frames, as the reduced motion
   * rule gives a new width a frame of its own. */
  const measure = (page: Page, offset: number, widths: readonly number[]) => page.evaluate(async ({ offset, widths }) => {
    const frame = document.querySelector<HTMLElement>("[data-one-row-frame]")!;
    const reads = [];
    for (const width of widths) {
      frame.style.width = `${width + offset}px`;
      for (let frames = 0; frames < 4; frames++) await new Promise((done) => requestAnimationFrame(done));
      reads.push((window as unknown as { __readOneRow: () => Read }).__readOneRow());
    }
    return reads;
  }, { offset, widths });

  const at = async (page: Page, offset: number, width: number) => (await measure(page, offset, [width]))[0]!;

  async function capture(page: Page, offset: number, name: string): Promise<void> {
    if (!outDir) return;
    mkdirSync(outDir, { recursive: true });
    for (const width of CAPTURED) {
      await at(page, offset, width);
      await page.locator("[data-composer-shell]").screenshot({ path: join(outDir, `${name}-${width}.png`), animations: "disabled" });
    }
  }

  const RANK: Record<Chip, number> = { folded: 0, icon: 1, cut: 2, full: 3 };

  function holds(reads: readonly Read[], widths: readonly number[], name: string): void {
    reads.forEach((r, i) => {
      const where = `${name} at ${widths[i]} px`;
      expect(Math.abs(r.inner - widths[i]!), `${where}: the box is ${r.inner} px`).toBeLessThanOrEqual(1);
      if (widths[i]! >= 560) expect(r.offRow, `${where}: a second row`).toEqual([]);
      else {
        // as on a box with no chip: the field keeps 12rem, the controls go under it
        expect(r.fieldWidth, `${where}: the draft is squeezed`).toBeGreaterThanOrEqual(192);
        if (r.offRow.length) expect(r.below, `${where}: controls beside a wrapped field`).toBe(true);
      }
      expect(r.outside, `${where}: outside the box`).toEqual([]);
      expect(r.overlaps, `${where}: controls overlap`).toEqual([]);
      // folded only under 35rem, and always there
      expect(r.chip === "folded", `${where}: the chip is ${r.chip}`).toBe(widths[i]! < 560);
      if (r.chip === "cut") expect(r.nameWidth, `${where}: the cut name is too short to read`).toBeGreaterThanOrEqual(71);
      if (r.chip === "icon") expect(r.accessibleName.length, `${where}: the icon has no name`).toBeGreaterThan(0);
      if (r.chip !== "folded") expect(r.title, where).toContain(r.accessibleName.replace(/…$/, ""));
    });
    // wider never shows less of the chip
    const ranks = reads.map((r) => RANK[r.chip]);
    expect(ranks, `${name}: the chip goes back and forth`).toEqual([...ranks].sort((a, b) => a - b));
  }

  /** "380-560 folded, 561-580 icon, ...": the thresholds, for the report. */
  const bands = (reads: readonly Read[], widths: readonly number[]) => reads.reduce<{ chip: Chip; from: number; to: number }[]>((all, r, i) => {
    const last = all.at(-1);
    if (last?.chip === r.chip) last.to = widths[i]!;
    else all.push({ chip: r.chip, from: widths[i]!, to: widths[i]! });
    return all;
  }, []).map((band) => `${band.from}-${band.to} ${band.chip}`).join(", ");

  const report: string[] = [];
  afterAll(() => {
    if (outDir && report.length) writeFileSync(join(outDir, "bands.txt"), `${report.join("\n")}\n`);
  });

  const NAMES = [["short name", ""], ["very long name", `name=${encodeURIComponent(LONG_NAME)}`]] as const;
  const STATES = ["empty", "long draft", "an attachment", "dictating"] as const;

  for (const [nameLabel, nameQuery] of NAMES) {
    for (const state of STATES) {
      for (const alert of [true, false]) {
        const title = `${nameLabel}, ${state}, ${alert ? "with" : "without"} words beside the ring`;
        it(`holds from 380 to 900 px: ${title}`, async () => {
          const { page, offset, close } = await open(`${nameQuery}${alert ? "&tokens=184000" : ""}`);
          try {
            if (state === "long draft") await page.locator(FIELD).fill(LONG_DRAFT);
            if (state === "an attachment") {
              await page.locator("[data-composer-box] input[type=file]").setInputFiles({ name: "quarterly-network-inventory.txt", mimeType: "text/plain", buffer: Buffer.from("synthetic") });
              await page.locator(FIELD).fill("See the file.");
            }
            if (state === "dictating") {
              await page.locator("[data-composer-mic]").click();
              await page.waitForSelector('[data-dictation-chip="recording"]');
            }
            const reads = await measure(page, offset, SWEPT);
            await capture(page, offset, `${nameLabel}-${state}-${alert ? "words" : "ring"}`.replaceAll(" ", "-"));
            report.push(`${title}: ${bands(reads, SWEPT)}; field ${Math.round(Math.min(...reads.map((r) => r.fieldWidth)))} px at least; words clipped ${reads.filter((r) => r.wordsClipped).length}`);
            holds(reads, SWEPT, title);
            // the ring stays in sight at every width (M-20261126-099, #10385)
            reads.forEach((r, i) => expect([r.ringShown, r.wordsClipped], `${title} at ${SWEPT[i]} px`).toEqual([true, false]));
            if (state === "empty") reads.forEach((r, i) => SWEPT[i]! >= 560 && expect(r.boxHeight, `${title} at ${SWEPT[i]} px`).toBeLessThanOrEqual(46));
            // the same width gives the same answer on the way back down
            const back = await measure(page, offset, [...SWEPT].reverse());
            expect(back.reverse().map((r) => r.chip)).toEqual(reads.map((r) => r.chip));
          } finally {
            await close();
          }
        }, 600_000);
      }
    }
  }

  it("cuts a very long name, legible at every width of the one row, and still opens the model menu", async () => {
    const { page, offset, close } = await open(`name=${encodeURIComponent(LONG_NAME)}`);
    try {
      const wide = await at(page, offset, 700);
      expect(wide.chip).toBe("cut");
      expect(wide.accessibleName).toBe(LONG_NAME);
      // the ring took the pill's place (#10385): the name stays legible down to one row's narrowest box.
      // The icon alone, for a bar with more in it, is composer-one-row.test.ts.
      const narrow = await at(page, offset, 562);
      expect([narrow.chip, narrow.accessibleName]).toEqual(["cut", LONG_NAME]);
      expect(narrow.nameWidth).toBeGreaterThanOrEqual(71);
      const chip = page.getByRole("button", { name: LONG_NAME });
      expect(await chip.count()).toBe(1);
      await chip.click();
      await page.waitForSelector("[data-model-menu]");
    } finally {
      await close();
    }
  }, 240_000);
});
