// The Inbox as a full page (#11389) in a real browser: what happy-dom cannot
// say. The session history on a phone (the browser's own Back), a head that
// keeps its height when the requests arrive, rows that stay inside the list
// while several are ticked, one Back arrow at a time, and the keyboard after
// Cmd and a click on the bell. Real App and server; the requests are made up.
import { Agent, get } from "node:http";

import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, runControlOmb } from "../control-omb.ts";
import { launchHeadlessBrowser } from "./headless-browser.ts";
import { mountPreview, type MountedPreview } from "./preview-fixture.ts";

type PageFile = { status: number; contentType: string | undefined; body: Buffer };
/** A few at a time: a page asks for over a thousand, more than the preview can accept at once. */
const readers = new Agent({ maxSockets: 16 });
const readFile = (url: string, accept: string) => new Promise<PageFile>((resolve, reject) => {
  get(url, { agent: readers, headers: { accept } }, (answer) => {
    const parts: Buffer[] = [];
    answer.on("data", (part: Buffer) => parts.push(part)).on("error", reject)
      .on("end", () => resolve({ status: answer.statusCode!, contentType: answer.headers["content-type"], body: Buffer.concat(parts) }));
  }).on("error", reject);
});

/** The page's own files, read once by this process and handed to Chrome. Chrome
 * drops the scripts in flight when a network interface of the computer comes or
 * goes, loopback included: the app then stays blank, or reloads itself in the
 * middle of a test to fetch a screen again (src/components/lazy-screen.tsx).
 * A file Chrome never asks the network for cannot be lost. */
const serveFiles = (context: BrowserContext, origin: string, files: Map<string, Promise<PageFile>>) =>
  context.route((url) => url.origin === origin && !/^\/(api|pages|\.well-known)\//.test(url.pathname), async (route) => {
    const request = route.request();
    const file = files.get(request.url()) ?? readFile(request.url(), request.headers().accept ?? "*/*");
    files.set(request.url(), file);
    await route.fulfill(await file);
  });

const PAGE = "[data-inbox-page]";
const LIST = "[data-inbox-page-list]";
const DETAIL = "[data-inbox-page-detail-pane]";
const LONG = "Billing follow-up assistant for the monthly invoices of every branch";

type Exit = "browser Back" | "List" | "Escape";
type Tab = "pending" | "history" | "journal";

/** One moment for every page opened: a link holds the time of a History row. */
const ANSWERED = new Date(Date.now() - 60_000).toISOString();

function requests(botId: string) {
  const row = (id: string, botName: string, permission: boolean, at: number) => ({
    key: `t-${id}:r-${id}`, threadId: `t-${id}`, requestId: `r-${id}`, botId: `${botId}-${id}`, botName, threadTitle: `A long conversation title about the ${id} of the week and the one after`,
    scope: "mine", kind: permission ? "permission" : "question", at, decidable: true, bulk: permission ? true : "question", ...(permission ? { tool: "Bash" } : {}),
    message: { id: `m-${id}`, role: "bot", kind: "options", at, card: permission
      ? { title: "Approval needed", subtitle: "ls", toolInput: JSON.stringify({ command: "ls" }), options: ["Allow", "Deny"], requestId: `r-${id}`, tool: "Bash" }
      : { title: "Question", subtitle: "", options: [], requestId: `r-${id}`, tool: "AskUserQuestion", requestType: "question", questionRequest: { version: 1, questions: [{ question: "Which one?", options: [{ label: "Staging" }, { label: "Production" }] }] } } },
  });
  const minutes = (count: number) => Date.parse(ANSWERED) - count * 60_000;
  return [row("report", "Iris", false, minutes(30)), row("invoices", LONG, true, minutes(20)), row("budget", "Milo", true, minutes(10))];
}

describe("the Inbox page in a browser", () => {
  let fixture: Awaited<ReturnType<typeof launchVerificationServer>>;
  let ui: MountedPreview;
  let browser: Browser;
  let botId = "";
  const files = new Map<string, Promise<PageFile>>();

  beforeAll(async () => {
    fixture = await launchVerificationServer();
    const { url } = fixture.info;
    ({ bot: { id: botId } } = await runControlOmb(["new-bot", "--name", "Nimbus", "--url", url]) as { bot: { id: string } });
    const headers = { origin: url, "content-type": "application/json" };
    const terms = await fetch(`${url}/api/me/terms`).then((r) => r.json()) as { current?: string };
    if (terms.current) await fetch(`${url}/api/me/terms`, { method: "POST", headers, body: JSON.stringify({ version: terms.current }) });
    ui = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__inbox.html", title: "Inbox", logLevel: "error" });
    browser = await launchHeadlessBrowser();
  }, 240_000);
  afterAll(async () => {
    await browser?.close();
    await ui?.close();
    await fixture?.close();
  });

  async function open({ width = 390, height = 844, lang = "en", layout = "sagax", hash = "", hidden = [] as string[], touch = false, hold, gone = new Set<string>() }: {
    width?: number; height?: number; lang?: string; layout?: string; hash?: string; hidden?: string[]; touch?: boolean; hold?: Promise<void>; gone?: Set<string>;
  } = {}): Promise<Page> {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", hasTouch: touch, isMobile: touch });
    await serveFiles(context, new URL(ui.previewUrl).origin, files);
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.addInitScript(([lang, layout, hidden]) => {
      localStorage.setItem("omb-language", lang as string);
      localStorage.setItem("sagax.interfaceLayout.v1", layout as string);
      if ((hidden as string[]).length) localStorage.setItem("sagax.uiLayout.v1", JSON.stringify({ version: 1, zones: { inboxPanes: { order: ["list"], hidden } } }));
    }, [lang, layout, hidden] as const);
    const at = ANSWERED;
    await page.route("**/api/approvals**", async (route) => {
      const url = new URL(route.request().url());
      const pending = requests(botId).filter((entry) => !gone.has(entry.key));
      if (route.request().method() !== "GET") return route.continue();
      if (url.pathname === "/api/approvals/journal") {
        return route.fulfill({ json: { days: Number(url.searchParams.get("days")), entries: ["pnpm lint", "pnpm test"].map((summary, i) => ({ key: `e${i}`, at, botId, botName: LONG, threadId: "t-report", tool: "Bash", summary, outcome: i ? "failed" : "allowed", decider: "no-card" })) } });
      }
      if (url.pathname !== "/api/approvals" || url.searchParams.has("waiting")) return route.continue();
      if (url.searchParams.has("count")) return route.fulfill({ json: { count: pending.length } });
      await hold;
      return route.fulfill({ json: { pending, count: pending.length, ignored: [], scopes: { org: false, team: false },
        history: ["first", "second"].map((id) => ({ at, decision: "user-approved", who: "Ada", botName: LONG, tool: "Bash", summary: `pnpm ${id}`, threadId: "t-report", requestId: id })) } });
    });
    await page.goto(`${ui.previewUrl}${hash}`, { timeout: 120_000 });
    await page.waitForSelector(hash ? PAGE : ".app-content-frame", { timeout: 90_000 });
    return page;
  }
  const close = async (page: Page) => {
    await page.context().unrouteAll({ behavior: "ignoreErrors" });
    await page.context().close();
  };
  const row = (page: Page, index = 0) => page.locator(`${LIST} [data-inbox-page-row]`).nth(index);
  /** The open request's words without its age, which moves on by itself. */
  const requestWords = async (page: Page) => (await page.locator(DETAIL).innerText()).replace(/ · \d+ min$/m, "");
  const chat = (page: Page) => page.waitForSelector(PAGE, { state: "detached" });
  const goTab = async (page: Page, tab: Tab) => {
    await page.click(`${PAGE} [data-page-tab="${tab}"]`);
    await row(page).waitFor();
  };
  const exit = async (page: Page, by: Exit) => {
    if (by === "browser Back") await page.goBack();
    else if (by === "List") await page.click("[data-inbox-page-list-back]");
    else await page.keyboard.press("Escape");
  };
  /** The list of `tab` is on screen, and settles there. */
  const atList = async (page: Page, tab: Tab) => {
    await page.waitForSelector(DETAIL, { state: "detached" });
    await page.waitForTimeout(150);
    expect(await page.locator(PAGE).getAttribute("data-inbox-page")).toBe(tab);
    await row(page).waitFor();
  };

  describe("on a phone, one step of history per request", () => {
    const tabs: Tab[] = ["pending", "history", "journal"];
    const exits: Exit[] = ["browser Back", "List", "Escape"];
    it.each(tabs.flatMap((tab) => exits.map((by) => [tab, by] as const)))("%s: %s returns to its list, and one Back more leaves", async (tab, by) => {
      const page = await open();
      try {
        await page.evaluate(() => { location.hash = "#inbox/page"; });
        await page.waitForSelector(PAGE);
        await goTab(page, tab);
        // twice: the first round leaves nothing behind for the second
        for (const index of [1, 0]) {
          const key = await row(page, index).evaluate((node) => node.closest("[data-key]")?.getAttribute("data-key"));
          await row(page, index).click();
          await page.waitForSelector(DETAIL);
          await exit(page, by);
          await atList(page, tab);
          expect(key, "the row has a name to come back to").toBeTruthy();
          expect(await page.evaluate(() => document.activeElement?.closest("[data-key]")?.getAttribute("data-key"))).toBe(key);
        }
        await page.goBack();
        await chat(page);
      } finally { await close(page); }
    }, 90_000);

    it("after an answer, the History's List stays in the History and no Back is dead", async () => {
      const page = await open();
      try {
        await page.evaluate(() => { location.hash = "#inbox/page"; });
        await row(page).click();
        await page.click(`${DETAIL} [data-ask-choice]`);
        await atList(page, "pending");
        await goTab(page, "history");
        await row(page).click();
        await page.click("[data-inbox-page-list-back]");
        await atList(page, "history");
        await goTab(page, "journal");
        await row(page).click();
        await page.waitForSelector(DETAIL);
        await page.keyboard.press("Escape");
        await atList(page, "journal");
        await page.goBack();
        await chat(page);
      } finally { await close(page); }
    }, 90_000);

    it("Forward onto a request answered since shows the list, and the next Back leaves", async () => {
      const gone = new Set<string>();
      const page = await open({ gone });
      try {
        await page.evaluate(() => { location.hash = "#inbox/page"; });
        await row(page).click();
        await page.waitForSelector(DETAIL);
        gone.add("t-report:r-report");
        await page.click(`${DETAIL} [data-ask-choice]`);
        await atList(page, "pending");
        await page.goForward();
        await page.waitForTimeout(600);
        await atList(page, "pending");
        expect(await page.evaluate(() => location.hash), "the list's own address").not.toContain("open=");
        await page.goBack();
        await chat(page);
      } finally { await close(page); }
    }, 90_000);

    it.each(["history", "journal"] as const)("%s: the keyboard's ring on the row come back to is drawn inside it, whole", async (tab) => {
      const page = await open();
      try {
        await page.evaluate(() => { location.hash = "#inbox/page"; });
        await page.waitForSelector(PAGE);
        await goTab(page, tab);
        await page.keyboard.press("Tab");
        await row(page).focus();
        await page.keyboard.press("Enter");
        await page.waitForSelector(DETAIL);
        await page.keyboard.press("Escape");
        await atList(page, tab);
        // the group cuts what is drawn outside its rows
        expect(await page.evaluate(() => {
          const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(document.activeElement!);
          return [document.activeElement!.matches("[data-inbox-page-row]"), outlineStyle, outlineWidth, outlineOffset];
        })).toEqual([true, "solid", "2px", "-2px"]);
        // come back to with the pointer, it wears none, as everywhere after a click
        await row(page).click();
        await page.waitForSelector(DETAIL);
        await page.click("[data-inbox-page-list-back]");
        await atList(page, tab);
        expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe("none");
      } finally { await close(page); }
    }, 90_000);

    it.each(tabs)("%s: a reload keeps the request open, Forward finds it, and a link to it has its list under it", async (tab) => {
      const page = await open();
      try {
        await page.evaluate(() => { location.hash = "#inbox/page"; });
        await page.waitForSelector(PAGE);
        await goTab(page, tab);
        await row(page, 1).click();
        await page.waitForSelector(DETAIL);
        const words = await requestWords(page);
        const link = await page.evaluate(() => location.hash);
        await page.reload();
        await page.waitForSelector(DETAIL, { timeout: 90_000 });
        await page.waitForTimeout(300);
        expect(await requestWords(page)).toBe(words);
        await page.goBack();
        await atList(page, tab);
        await page.goForward();
        await page.waitForSelector(DETAIL);
        expect(await requestWords(page)).toBe(words);
        const other = await open({ hash: link });
        try {
          await other.waitForSelector(DETAIL);
          expect(await requestWords(other)).toBe(words);
          await other.goBack();
          await atList(other, tab);
        } finally { await close(other); }
      } finally { await close(page); }
    }, 120_000);
  });

  it.each([[390, "en", "sagax"], [390, "fr", "sagax"], [390, "fr", "claude"], [390, "fr", "dots"], [768, "fr", "dots"], [768, "fr", "sagax"], [1440, "fr", "sagax"]])(
    "keeps its head on the same lines when the requests arrive: %i %s %s", async (width, lang, layout) => {
      let arrive = () => {};
      const page = await open({ width, height: 900, lang, layout, hash: "#inbox/page", hold: new Promise((done) => { arrive = done; }) });
      const head = () => page.evaluate(() => {
        const box = (selector: string) => document.querySelector(`[data-inbox-page] ${selector}`)!.getBoundingClientRect();
        return { head: Math.round(box("[data-page-header]").height), bot: Math.round(box("[data-inbox-page-filter=bot]").width),
          line: Math.round(Math.abs((box("[data-inbox-options]").top + box("[data-inbox-options]").bottom) / 2 - (box("[data-inbox-page-filter=bot]").top + box("[data-inbox-page-filter=bot]").bottom) / 2)) };
      });
      try {
        await page.waitForSelector("[data-inbox-page-filter=bot]");
        const before = await head();
        arrive();
        await row(page).waitFor();
        await page.waitForTimeout(200);
        const after = await head();
        expect(after).toEqual(before);
        expect(after.line, "More options stands on the filters' line").toBeLessThanOrEqual(1);
        expect(await page.evaluate(() => { const at = document.querySelector("[data-inbox-page] [data-inbox-options]")!.getBoundingClientRect(); return at.right <= innerWidth; })).toBe(true);
      } finally { await close(page); }
    }, 90_000);

  it.each([[1440, "page"], [390, "page"], [390, "tray"]] as const)("keeps every row inside the list while several are ticked: %i, the %s", async (width, where) => {
    const page = await open({ width, lang: "fr", hash: where === "page" ? "#inbox/page" : "" });
    try {
      if (where === "tray") await page.evaluate(() => { location.hash = "#approvals"; });
      const scope = where === "page" ? LIST : "[data-inbox-tray]";
      await page.locator(`${scope} [data-approval-row]`).first().waitFor();
      await page.click(`${where === "page" ? PAGE : scope} [data-inbox-options]`);
      await page.click("[data-inbox-select]");
      await page.waitForTimeout(300);
      const wide = await page.locator(scope).evaluate((root) => [root, ...root.querySelectorAll<HTMLElement>("*")]
        .filter((node) => ["auto", "scroll"].includes(getComputedStyle(node).overflowX) && node.scrollWidth > node.clientWidth).map((node) => `${node.scrollWidth} > ${node.clientWidth}`));
      expect(wide).toEqual([]);
    } finally { await close(page); }
  }, 90_000);

  it.each(["sagax", "claude", "grok", "dots"])("shows one Back arrow at a time on a phone, in line with the head: %s", async (layout) => {
    // under a finger the Claude layout draws the arrow in a 44 px target
    const page = await open({ layout, touch: true, hash: "#inbox/page" });
    const arrows = () => page.locator(`${PAGE} .lucide-arrow-left`).evaluateAll((all) => all.filter((node) => (node as HTMLElement).getClientRects().length).map((node) => Math.round(node.getBoundingClientRect().left)));
    try {
      await row(page).waitFor();
      const words = await page.locator(`${PAGE} [data-page-subtitle]`).evaluate((node) => Math.round(node.getBoundingClientRect().left));
      const list = await arrows();
      expect(list).toHaveLength(1);
      expect(Math.abs(list[0]! - words), "the arrow over the words under it").toBeLessThanOrEqual(3);
      await row(page).click();
      await page.waitForSelector(DETAIL);
      expect(await arrows()).toHaveLength(1);
    } finally { await close(page); }
  }, 90_000);

  it.each(["sagax-dark", "sagax-light", "reference-dark"])("stands the open card on a ground of its own, and the boxes in it on another: %s", async (skin) => {
    const page = await open({ width: 1440, height: 900, hash: "#inbox/page" });
    try {
      await page.waitForSelector(`${DETAIL} [data-inbox-open]`);
      const [ground, card, box] = await page.evaluate((skin) => {
        document.documentElement.dataset.skin = skin;
        const open = document.querySelector("[data-inbox-page-detail-pane] [data-inbox-open]")!;
        const probe = open.firstElementChild!.appendChild(document.createElement("i"));
        probe.style.cssText = "transition: none; background: var(--color-inset)";
        (open as HTMLElement).style.transition = "none";
        return [getComputedStyle(document.querySelector("[data-inbox-page]")!).backgroundColor, getComputedStyle(open).backgroundColor, getComputedStyle(probe).backgroundColor];
      }, skin);
      expect(card).not.toBe(ground);
      expect(box).not.toBe(card);
    } finally { await close(page); }
  }, 90_000);

  it("answers Escape right after Cmd and a click on the bell", async () => {
    const page = await open({ width: 1440, height: 900 });
    try {
      await page.locator("[data-sidebar-inbox-bell]").first().click({ modifiers: ["Meta"] });
      await row(page).waitFor();
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[data-inbox-page]")))).toBe(true);
      await page.keyboard.press("Escape");
      await chat(page);
    } finally { await close(page); }
  }, 90_000);

  it.each(["pending", "history", "journal"] as const)("opens a row in the list's place when the request's pane is hidden: %s", async (tab) => {
    const page = await open({ width: 1440, height: 900, hash: "#inbox/page", hidden: ["detail"] });
    try {
      await goTab(page, tab);
      expect(await page.locator(DETAIL).count()).toBe(0);
      await row(page, 1).click();
      await page.waitForSelector(DETAIL);
      await page.click("[data-inbox-page-list-back]");
      await atList(page, tab);
    } finally { await close(page); }
  }, 90_000);
});
