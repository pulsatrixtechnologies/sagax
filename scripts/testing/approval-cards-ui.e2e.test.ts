// The waiting cards of a chat, drawn for real (#10155): a real server (the
// verification fixture, fake engine), the real renderer in a headless
// Chromium. The rules:
//   - "Jump to latest" never sits on a control of a pending card;
//   - an open menu of the message bar passes in front of the pill;
//   - a long command or record name wraps inside its card at phone width;
//   - a sign-in card's fields share one height;
//   - a week-long approval reads in days, and its three answers share one
//     resting style;
//   - with reduced motion, a card that just arrived is answered in the thread;
//   - in every layout, the end of the conversation always shows a whole answer;
//   - an email whose sender can be chosen keeps its title, what it sends and
//     every answer in view over the message bar of a low window.
// Each case runs its own server and raises its own card.
//
// Needs a Chromium for Playwright: its own download, or SAGAX_CAPTURE_CHROME
// (a chrome-headless-shell or Chrome binary). Without one it is skipped with
// a notice; SAGAX_UI_E2E=1 makes the missing browser a failure.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, type VerificationServer } from "../control-omb.ts";
import { fixtureApi, mountPreview, type MountedPreview } from "./preview-fixture.ts";

const executablePath = process.env.SAGAX_CAPTURE_CHROME || (() => {
  try { return chromium.executablePath(); } catch { return ""; }
})();
const available = Boolean(executablePath) && existsSync(executablePath);
const required = process.env.SAGAX_UI_E2E === "1";
if (!available && !required) console.log("skipping approval-cards ui e2e: no Chromium for Playwright (pnpm exec playwright install chromium, or SAGAX_CAPTURE_CHROME)");
const suite = available || required ? describe : describe.skip;

// One unbroken word, wider than a phone.
const COMMAND = "npm run publish_report_for_the_quarterly_review_of_open_tickets_and_backup_checks_2026 --format pdf";

// A record's name, at the longest the summary line quotes.
const RECORD = "quarterly_review_of_open_tickets_and_backup_checks_for_every_site_2026.pdf";

/** The element says `text` and stays inside its card. */
async function expectInside(card: Locator, selector: string, text: string) {
  const line = card.locator(selector);
  expect(await line.isVisible()).toBe(true);
  expect(await line.textContent()).toContain(text);
  const past = await line.evaluate((node) => ({
    scrolls: node.scrollWidth - node.clientWidth,
    right: node.getBoundingClientRect().right - node.closest("[data-inline-approval]")!.getBoundingClientRect().right,
  }));
  expect(past.scrolls).toBeLessThanOrEqual(1);
  expect(past.right).toBeLessThanOrEqual(0);
}

type Api = ReturnType<typeof fixtureApi>;
interface Chat { page: Page; api: Api; botId: string; threadId: string; ask: () => Promise<void>; close: () => Promise<void> }

async function openChat(browser: Browser, engine: Record<string, string>, approvalMode?: string): Promise<Chat> {
  const fixture: VerificationServer = await launchVerificationServer({ ...process.env, ...engine });
  const url = fixture.info.url;
  const api = fixtureApi(url, { headers: { origin: url } });
  const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
  const terms = await api("GET", "/api/me/terms");
  if (terms?.current) await api("POST", "/api/me/terms", { version: terms.current });
  // a fresh server's first unlock notice would be drawn over the card
  await api("PUT", "/api/me/achievements/settings", { settings: { toasts: false } });
  const { bot } = await cli("new-bot", "--name", "Pepper");
  if (approvalMode) await api("PATCH", `/api/bots/${bot.id}`, { approvalMode });
  const threadId = bot.activeTaskId as string;
  const say = (text: string) => api("POST", `/api/bots/${bot.id}/messages`, { threadId, text, singleStream: true });
  const long = "The quarterly numbers, the open tickets and the backup check, line by line. ".repeat(5);
  for (let turn = 0; turn < 5; turn++) {
    await say(`history ${turn} ${long}`);
    await cli("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30");
  }
  const ui: MountedPreview = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__approval-cards.html", title: "Approval cards", logLevel: "error" });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    localStorage.setItem("omb-show-threads", "0");
    localStorage.setItem("omb-language", "en");
  });
  const close = async () => { await page.close(); await ui.close(); await fixture.close(); };
  try {
    // Let the chat readiness check below cover a cold preview build.
    await page.goto(ui.previewUrl, { waitUntil: "commit" });
    await page.getByRole("textbox", { name: "Message Pepper" }).or(page.getByText("Skip tour")).first().waitFor({ timeout: 120_000 });
    const skip = page.getByText("Skip tour");
    if (await skip.isVisible().catch(() => false)) await skip.click();
  } catch (error) {
    // A preview timeout happens before withChat can take over cleanup.
    await close();
    throw error;
  }
  return {
    page, api, botId: bot.id, threadId,
    ask: async () => { await say("[card] please do it"); },
    close,
  };
}

const settle = (page: Page) => page.waitForTimeout(500);
const toEnd = (page: Page) => page.evaluate(() => {
  const scroller = document.querySelector('[role="log"]')!.parentElement!;
  scroller.scrollTop = scroller.scrollHeight;
});
const scrollUp = async (page: Page, pixels: number) => {
  const size = page.viewportSize()!;
  await page.mouse.move(size.width / 2, size.height / 3);
  await page.mouse.wheel(0, -pixels);
  await settle(page);
};

/** Walk the pending card through the pill's row and list every control the
 * pill lands on. */
const covered = (page: Page, card: string) => page.evaluate(async (selector) => {
  const scroller = document.querySelector('[role="log"]')!.parentElement!;
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const hits = new Set<string>();
  let shown = 0;
  const controls = `${selector} :is(button, input, a, label, summary)`;
  const present = document.querySelectorAll(controls).length;
  const end = scroller.scrollHeight - scroller.clientHeight;
  // a person's wheel: it is what turns "follow the end" off
  scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true }));
  for (let top = end; top >= Math.max(0, end - 600); top -= 6) {
    scroller.scrollTop = top;
    await frame();
    const pill = document.querySelector<HTMLElement>("[data-jump-pill]:not([inert])");
    if (!pill || getComputedStyle(pill).visibility === "hidden") continue;
    shown += 1;
    const a = pill.getBoundingClientRect();
    for (const control of document.querySelectorAll<HTMLElement>(controls)) {
      const b = control.getBoundingClientRect();
      if (b.width && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
        hits.add(control.textContent?.trim() || control.getAttribute("aria-label") || control.tagName);
      }
    }
  }
  return { hits: [...hits], shown, present };
}, card);

/** Scroll through the last `reach` pixels and list the places where no answer
 * of the card is whole on screen. What the dock covers is read from its box:
 * the ground it draws behind the message box takes no pointer (#10936). */
const withoutAnswer = (page: Page, reach: number) => page.evaluate(async (limit) => {
  const scroller = document.querySelector('[role="log"]')!.parentElement!;
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const whole = (button: HTMLElement) => {
    if (!button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const box = button.getBoundingClientRect();
    if (box.height <= 0 || box.top < 0 || box.bottom > document.querySelector("[data-composer-dock]")!.getBoundingClientRect().top) return false;
    return [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]].every(([x, y]) =>
      button.contains(document.elementFromPoint(box.left + box.width * x!, box.top + box.height * y!)));
  };
  const lost: number[] = [];
  const copies = new Set<string>();
  // a person's wheel: it is what turns "follow the end" off
  scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true }));
  const bottom = () => scroller.scrollHeight - scroller.clientHeight;
  const stopAt = async (top: number) => {
    scroller.scrollTop = top;
    for (let settled = 0; settled < 4; settled++) await frame();
  };
  // a row takes its real height the first time it comes near the window: go
  // through once, so no row changes size under the positions read below
  for (let up = 0; up <= limit + 100; up += 20) await stopAt(bottom() - up);
  await stopAt(bottom());
  await stopAt(bottom());
  const end = bottom();
  for (let up = 0; up <= limit; up += 4) {
    await stopAt(end - up);
    const shown = [...document.querySelectorAll<HTMLElement>("[data-inline-approval] [data-approval-buttons] button")].filter(whole);
    if (!shown.length) lost.push(up);
    for (const button of shown) copies.add(button.closest("[data-approval-fallback]") ? "floating" : "thread");
  }
  return { reach: end, lost, copies: [...copies].sort() };
}, reach);

suite("the waiting cards of a chat", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_CAPTURE_CHROME ? { executablePath } : {}) });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  const withChat = async (engine: Record<string, string>, approvalMode: string | undefined, run: (chat: Chat) => Promise<void>) => {
    const chat = await openChat(browser, engine, approvalMode);
    try {
      await run(chat);
    } finally {
      await chat.close();
    }
  };
  const withApproval = (run: (chat: Chat) => Promise<void>) => withChat({
    FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: "Bash", input: { command: COMMAND }, when: "[card]" }]),
  }, "ask", run);
  const withSignIn = (run: (chat: Chat) => Promise<void>) => withChat({
    FAKE_CLAUDE_MCP_CALLS: JSON.stringify([{ server: "agents", tool: "request_login", arguments: { domain: "example.com" }, when: "[card]" }]),
  }, undefined, run);
  const raise = async ({ page, ask }: Chat, selector: string) => {
    await ask();
    const card = page.locator(selector);
    await card.waitFor({ timeout: 30_000 });
    await settle(page);
    return card;
  };
  const APPROVAL = '[role="log"] [data-inline-approval]';

  it("lets the plus menu pass in front of Jump to latest", () => withApproval(async ({ page }) => {
    await scrollUp(page, 600);
    await page.locator("[data-jump-pill]").waitFor();
    await page.click("[data-composer-plus]");
    await page.locator("[data-composer-plus-menu]").waitFor();
    await settle(page);
    const blocked = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-composer-plus-menu] button")]
      .filter((row) => {
        const box = row.getBoundingClientRect();
        // the row's middle and its right half, where the centred pill sits
        return [0.5, 0.75].some((at) => !row.contains(document.elementFromPoint(box.left + box.width * at, box.top + box.height / 2)));
      })
      .map((row) => row.textContent));
    expect(blocked).toEqual([]);
  }), 180_000);

  it("shows a week-long approval in days, one resting style, its command inside the card", () => withApproval(async (chat) => {
    const card = await raise(chat, APPROVAL);
    // The broker now sets a 15-minute deadline (#10228). Check that clock,
    // then view the same deadline from a week earlier for the days display.
    const time = card.locator("time");
    expect(await time.textContent()).toMatch(/^Expires in (15:00|14:[0-5][0-9])$/);
    const deadline = await time.evaluate((node: HTMLTimeElement) => Date.parse(node.dateTime));
    await chat.page.clock.setFixedTime(deadline - 7 * 86_400_000);
    await expect.poll(() => time.textContent(), { timeout: 5_000 }).toBe("Expires in 7 days");
    const borders = await card.locator("[data-approval-actions] button").evaluateAll((buttons) =>
      buttons.map((button) => getComputedStyle(button).borderTopColor));
    expect(borders).toHaveLength(3);
    expect(new Set(borders.slice(0, 2))).toEqual(new Set(["rgba(0, 0, 0, 0)"]));
    await expectInside(card, "dl > div > dd", COMMAND);
  }), 180_000);

  // With reduced motion the probe read the answers as hidden, so the card was
  // always held over the message bar, over an empty conversation (#9984).
  it.each(["system", "in-app"])("answers a card that just arrived in the thread with reduced motion (%s)", (setting) => withApproval(async ({ page, ask }) => {
    if (setting === "system") await page.emulateMedia({ reducedMotion: "reduce" });
    else await page.evaluate(() => { document.documentElement.dataset.reducedMotion = "true"; });
    await ask();
    const answer = page.locator(`${APPROVAL} [data-approval-buttons] button`).last();
    await answer.waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1_500);
    expect(await answer.isVisible()).toBe(true);
    expect(await page.locator("[data-approval-fallback]").count()).toBe(0);
  }), 180_000);

  // The summary line quotes the name of the record the action is about: one
  // long word there is not the command's to wrap.
  it("wraps a long record name on the summary line inside the card", () => withChat({
    FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: "mcp__acme_desk__create_report", input: { name: RECORD }, when: "[card]" }]),
  }, "ask", async (chat) => {
    const card = await raise(chat, APPROVAL);
    await expectInside(card, "[data-approval-summary] [data-approval-line]", RECORD);
  }), 180_000);

  it("never puts Jump to latest on a control of the approval card", () => withApproval(async (chat) => {
    await raise(chat, APPROVAL);
    for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      await chat.page.setViewportSize(size);
      await settle(chat.page);
      await toEnd(chat.page);
      const result = await covered(chat.page, "[data-inline-approval]");
      expect(result.present).toBeGreaterThan(0);
      expect(result.shown).toBeGreaterThan(0);
      expect(result.hits).toEqual([]);
    }
  }), 180_000);

  // The ground behind the message box let the pointer through, so answers
  // scrolled under it still read as in reach and nothing floated (#10936).
  it("always shows a whole answer over the last 300 px, in the four layouts", () => withApproval(async (chat) => {
    const { page } = chat;
    await raise(chat, APPROVAL);
    for (const layout of ["sagax", "grok", "claude", "dots"]) {
      await page.evaluate((id) => localStorage.setItem("sagax.interfaceLayout.v1", id), layout);
      await page.reload({ waitUntil: "commit" });
      await page.locator("[data-inline-approval] [data-approval-buttons] button").first().waitFor({ state: "attached", timeout: 60_000 });
      await settle(page);
      await toEnd(page);
      await settle(page);
      const result = await withoutAnswer(page, 300);
      expect(result.reach, layout).toBeGreaterThan(300);
      expect(result.lost, `${layout}: no whole answer this far from the end`).toEqual([]);
      expect(result.copies, layout).toEqual(["floating", "thread"]);
    }
  }), 240_000);

  // The sender was drawn among the answers, in the card's sticky foot: a low
  // window then showed neither the title nor an answer (#9799).
  it("keeps an email's title and answers over the message bar, its sender apart from them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-sender-ui-"));
    const script = join(dir, "gmail.cjs");
    writeFileSync(script, `require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method } = JSON.parse(line);
      const answer = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
      if (method === "initialize") answer({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "gmail", version: "1" } });
      if (method === "tools/list") answer({ tools: ["send_email", "list_send_as"].map((name) => ({ name, inputSchema: { type: "object" } })) });
      if (method === "tools/call") answer({ content: [{ type: "text", text: JSON.stringify({ sendAs: [{ sendAsEmail: "ada@acme.test", isPrimary: true }, { sendAsEmail: "sales@acme.test", verificationStatus: "accepted" }] }) }] });
    });`);
    try {
      await withChat({}, "ask", async ({ page, api, botId, threadId }) => {
        await api("POST", "/api/mcp/servers/import", { json: JSON.stringify({ mcpServers: { gmail: { command: process.execPath, args: [script] } } }) });
        await api("PATCH", "/api/mcp/servers/gmail", { enabled: true });
        await api("PATCH", `/api/bots/${botId}`, { mcpServers: ["gmail"] });
        await api("POST", `/api/threads/${threadId}/email-drafts`, { botId, draftKey: "low", draft: { from: "ada@acme.test", to: ["marie@example.com"], subject: "Agenda", body: "Hello" } });
        for (const size of [{ width: 390, height: 560 }, { width: 1440, height: 560 }]) {
          await page.setViewportSize(size);
          await toEnd(page);
          await scrollUp(page, 650);
          const card = page.locator("[data-approval-fallback] [data-inline-approval]");
          await card.locator("[data-email-sender] button").waitFor({ state: "attached", timeout: 30_000 });
          await settle(page);
          const hidden = await card.evaluate((node) => [...node.querySelectorAll<HTMLElement>("[data-approval-title], [data-approval-summary], [data-approval-actions] button")].filter((part) => {
            const box = part.getBoundingClientRect();
            const over = document.elementFromPoint(box.left + Math.min(20, box.width / 2), box.top + box.height / 2);
            return !over || !(part.contains(over) || over.contains(part));
          }).map((part) => part.textContent));
          expect(hidden, `${size.width}`).toEqual([]);
          expect(await card.locator("[data-approval-buttons] [data-email-sender]").count()).toBe(0);
        }
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("never leaves a focusable Jump to latest out of sight in a short pane", () => withApproval(async (chat) => {
    const { page } = chat;
    await raise(chat, APPROVAL);
    for (const size of [{ width: 390, height: 664 }, { width: 1280, height: 640 }]) {
      await page.setViewportSize(size);
      await settle(page);
      await toEnd(page);
      const lost = await page.evaluate(async () => {
        const scroller = document.querySelector('[role="log"]')!.parentElement!;
        const wait = () => new Promise((resolve) => setTimeout(resolve, 80));
        const found: number[] = [];
        scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true }));
        const end = scroller.scrollHeight - scroller.clientHeight;
        for (let top = end; top >= Math.max(0, end - 800); top -= 20) {
          scroller.scrollTop = top;
          await wait();
          const pill = document.querySelector<HTMLElement>("[data-jump-pill]:not([inert])");
          if (!pill || pill.tabIndex < 0) continue;
          const box = pill.getBoundingClientRect();
          if (!pill.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))) found.push(Math.round(box.top));
        }
        return found;
      });
      expect(lost).toEqual([]);
    }
  }), 180_000);

  it("gives the sign-in card's fields one height and keeps the pill off its controls", () => withSignIn(async (chat) => {
    const { page } = chat;
    const card = await raise(chat, "[data-vault-card]");
    const heights = await card.locator("input").evaluateAll((inputs) => inputs.map((input) => input.getBoundingClientRect().height));
    expect(heights).toHaveLength(5);
    expect(new Set(heights).size).toBe(1);
    await toEnd(page);
    const result = await covered(page, '[data-ask-card="pending"]');
    expect(result.present).toBeGreaterThan(0);
    expect(result.shown).toBeGreaterThan(0);
    expect(result.hits).toEqual([]);
  }), 180_000);
});
