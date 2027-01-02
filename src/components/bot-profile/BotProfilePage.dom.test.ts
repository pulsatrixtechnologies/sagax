// @vitest-environment happy-dom
// The bot profile page after the 2026-11-06 refonte (the owner): one column on
// every tab, every section a plain filled card in the style of General >
// Channels and Access (no border, no ring, no underlined link), every
// section of the former editor still named, and one option in one place:
// who pays, sharing, usage, changes and the Plugins link each render once
// on the whole page. Rendered on the bot editor gallery's stand-in /api, in
// an organization (sharing, payer and grants exist there), every fold open.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { Action } from "@/state/store";
import { setLocale, t } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { editBotFixture } from "@/gallery/edit-bot-api";
import { loadPerspicaxOrg } from "@/lib/perspicax-org";
import {
  BOT_PROFILE_CARD_SECTIONS,
  BOT_PROFILE_SUBPAGES,
  BOT_PROFILE_SUBPAGE_SECTIONS,
  BOT_PROFILE_TABS,
  botProfileTabOfPage,
  type BotProfileSubPage,
  type BotProfileTab,
} from "@/lib/persona-sections";
import { openFolds } from "../settings/nested-surfaces";
import { loadAllBakedStills } from "../shape-stills";
import { completeMascotLook, type MascotLook } from "../../../shared/mascot-look";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("../DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "cua-driver-unavailable", message: "" } }, ready: true }),
}));

class FixtureEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor(readonly url: string) {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

/** The classes of a bordered or linked control: none may sit inside the
 * column (docs/design/ux-reference-grokbot-cursor.md, General's cards). */
const SMELL = /(?:^|\s)(?:border-border|border-hairline(?:-\w+)?|border-\[0\.5px\]|border-accent-border|ring-border|hover:underline|underline)(?:\s|$)/;

let fixture = editBotFixture(true);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** What the server answers for the bot's Slack link (null: no answer, as a local install). */
let slackAnswer: unknown = null;
/** What the server answers for the bot's grants (null: the fixture's own). */
let grantsAnswer: unknown = null;
/** What the server answers for the bot's capabilities, servers and vault (null: the fixture's own). */
let capabilitiesAnswer: unknown = null;
let serversAnswer: unknown = null;
let vaultAnswer: unknown = null;
/** What the server answers for the bot's skills (null: the fixture's own). */
let skillsAnswer: unknown = null;
/** Who the server says the viewer is (null: no viewer, as a solo install). */
let viewerAnswer: unknown = null;
/** What the server lists for routines once a test has stated runs (#5236): the
 * app reads the listing again one second after it opens, and the gallery's
 * own listing has no run, so it took the test's runs away on a slow runner. */
let routinesAnswer: unknown = null;
/** How many times the page read the routines listing since it was mounted. */
let routinesListings = 0;
/** The messages the page sent to a bot (#4098: New outcome). */
const sentMessages: Array<{ path: string; body: Record<string, unknown> }> = [];
/** Cancel-run POSTs from the Outcomes needs-you card (#4897). */
const cancelledRuns: string[] = [];

const { StoreProvider, useStore } = await import("@/state/store");
const { PersonaEditorModal } = await import("../persona/PersonaEditorModal");

let dispatch: (action: Action) => void;
/** The store as the page last rendered it (#4098: where a pointer led). */
let latest: { personaEditor: unknown; routineRunWindow: { runId: string } | null; routineFocus: unknown };
function Shell() {
  const { state, dispatch: dispatchNow } = useStore();
  dispatch = dispatchNow;
  latest = state as never;
  const { bot, neighbours, routines } = fixture;
  useEffect(() => {
    dispatch({ type: "hydrate", bots: [bot, ...neighbours], groups: [], sections: [], computerControl: {} } as never);
    // a server with spoken replies: the Voice sub-page has its voice rows (#3398: "Notify me" moved to General)
    dispatch({ type: "configStatus", config: { tts: { configured: false }, ...(viewerAnswer ? { viewer: viewerAnswer } : {}) } } as never);
    dispatch({ type: "routinesHydrated", routines, runs: [] } as never);
    dispatch({ type: "instances", instances: [{ instanceId: "claude", driverKind: "grokAgent", displayName: "Grok", snapshot: { status: "ready" }, capabilities: { browserMcp: true, computerMcp: true }, models: { default: "sonnet", options: [{ id: "sonnet", label: "Sonnet" }] } }] } as never);
    dispatch({ type: "select", id: bot.id } as never);
  }, []);
  return createElement(PersonaEditorModal);
}

let host: HTMLDivElement;
let root: Root;
/** Waits for a lazy screen's chunk (seconds, not rounds: a cold import is slow alone). */
const until = async (found: () => unknown, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!found() && Date.now() < end) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
};
/** Twelve turns, then more until the page stops changing, up to 15s.
 * A fixed twelve turns lost a guard once on a loaded release cut (#4478). */
const settle = async () => {
  const end = Date.now() + 15_000;
  let previous = "";
  let frames = 0;
  while (Date.now() < end) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    frames += 1;
    const html = document.body.innerHTML;
    if (frames >= 12 && html === previous) return;
    previous = html;
  }
};

beforeAll(async () => {
  setAdvancedMode(true);
  vi.stubGlobal("EventSource", FixtureEventSource);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost/");
    if (init?.method === "POST" && /^\/api\/bots\/[^/]+\/messages$/.test(url.pathname)) {
      sentMessages.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      return Promise.resolve(json({ ok: true }, 202));
    }
    if (init?.method === "POST" && /^\/api\/routine-runs\/[^/]+\/cancel$/.test(url.pathname)) {
      cancelledRuns.push(url.pathname);
      return Promise.resolve(json({ run: { id: "run-w", status: "cancelled" } }));
    }
    if (slackAnswer && url.pathname.endsWith("/slack-management")) return Promise.resolve(json(slackAnswer));
    if (grantsAnswer && url.pathname.endsWith("/grants")) return Promise.resolve(json(grantsAnswer));
    if (capabilitiesAnswer && url.pathname.endsWith("/capabilities")) return Promise.resolve(json(capabilitiesAnswer));
    if (serversAnswer && url.pathname === "/api/mcp/servers") return Promise.resolve(json(serversAnswer));
    if (vaultAnswer && url.pathname.endsWith("/credentials/list")) return Promise.resolve(json(vaultAnswer));
    if (skillsAnswer && /\/api\/bots\/[^/]+\/skills$/.test(url.pathname)) return Promise.resolve(json(skillsAnswer));
    if (url.pathname === "/api/routines") {
      routinesListings += 1;
      if (routinesAnswer) return Promise.resolve(json(routinesAnswer));
    }
    const answer = fixture.answer(url.pathname);
    // The store refreshes the config after mounting. Keep the same viewer as the initial config.
    if (url.pathname === "/api/config" && answer && viewerAnswer) {
      const viewer = viewerAnswer;
      return answer.json().then((config) => json({ ...config, viewer }));
    }
    return Promise.resolve(answer ?? json({ error: "not in this gallery" }, 404));
  });
  if (!("checkVisibility" in Element.prototype)) Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true });
  if (!("scrollIntoView" in Element.prototype)) Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  slackAnswer = null;
  grantsAnswer = null;
  capabilitiesAnswer = null;
  serversAnswer = null;
  vaultAnswer = null;
  skillsAnswer = null;
  viewerAnswer = null;
  routinesAnswer = null;
  sentMessages.length = 0;
  cancelledRuns.length = 0;
});

async function mount(locale: "en" | "fr", org = true, look?: MascotLook) {
  setLocale(locale);
  fixture = editBotFixture(org);
  if (look) (fixture.bot as { mascotLook?: MascotLook }).mascotLook = look;
  routinesListings = 0;
  // the organization probe is cached once per page: ask again for this fixture
  await loadPerspicaxOrg(true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(StoreProvider, null, createElement(Shell))); });
  await settle();
}

async function unfold(node: HTMLElement) {
  for (let round = 0; round < 4; round += 1) {
    let opened = 0;
    await act(async () => { opened = openFolds(node); });
    await settle();
    if (!opened) break;
  }
}

type View = { tab: BotProfileTab } | { page: BotProfileSubPage };
const VIEWS: View[] = [...BOT_PROFILE_TABS.map((tab) => ({ tab })), ...BOT_PROFILE_SUBPAGES.map((page) => ({ page }))];
const viewName = (view: View) => ("tab" in view ? `tab:${view.tab}` : `page:${view.page}`);

const click = async (node: HTMLElement | null, what: string) => {
  if (!node) throw new Error(`nothing to click: ${what}`);
  await act(async () => { node.click(); });
  await settle();
};

/** The modals open over the page (#4470), the top one last. */
const openModals = () => Array.from(document.querySelectorAll<HTMLElement>("[data-bot-page-modal]"));

/** The page's column on a tab's home (V6, #2612): close any modal of the
 * page (#4470), then the tab. */
async function home(tab: BotProfileTab): Promise<HTMLElement> {
  if (!host.querySelector("[data-persona-modal]")) {
    await act(async () => { dispatch({ type: "openPersonaEditor", botId: fixture.bot.id, section: "overview" } as never); });
    await settle();
  }
  for (const modal of openModals().reverse()) await click(modal.querySelector<HTMLElement>(":scope > [data-dialog-close]"), "close the modal");
  await click(host.querySelector<HTMLElement>(`[data-bot-profile-tab="${tab}"]`), `tab ${tab}`);
  const page = host.querySelector<HTMLElement>("[data-persona-modal]")!;
  expect(page.getAttribute("data-bot-profile-tab-current")).toBe(tab);
  return page.querySelector<HTMLElement>("[data-bot-profile-column]")!;
}

/** The page's column once a tab's home is open, or the modal of a sub-page
 * opened from its row (#4470), every fold unfolded. */
async function column(view: View): Promise<HTMLElement> {
  if ("tab" in view) {
    const node = await home(view.tab);
    await unfold(node);
    return node;
  }
  const node = await home(botProfileTabOfPage(view.page));
  // Personality has no row (owner 2026-11-19): the Bot folder's SOUL.md opens it through this link;
  // Routines has none either (M-20261119-081): a link (the bot panel, Outcomes) opens it
  if (view.page === "personality") await act(async () => { dispatch({ type: "personaEditorSection", section: "soul" } as never); });
  else if (view.page === "routines") await act(async () => { dispatch({ type: "personaEditorSection", section: "routines" } as never); });
  else await click(node.querySelector<HTMLElement>(`[data-bot-profile-subpage-open="${view.page}"]`), `row ${view.page}`);
  await settle();
  expect(host.querySelector("[data-persona-modal]")!.getAttribute("data-bot-profile-subpage-current")).toBe(view.page);
  const modal = document.querySelector<HTMLElement>(`[data-bot-page-modal="page-${view.page}"]`)!;
  expect(modal, `the modal of ${view.page}`).not.toBeNull();
  await unfold(modal);
  return modal;
}

/** What a view shows under the header: the tab's rows or the sub-page. */
const scope = (node: HTMLElement, view: View) =>
  node.querySelector<HTMLElement>("tab" in view ? `[data-bot-profile-panel="${view.tab}"]` : `[data-bot-profile-subpage="${view.page}"]`)!;

/** The mascot editor (preview, moves, character grid, Reset/Randomize),
 * now the Appearance tab, keeps its own chips and fields (the editor's
 * scope, fix/bot-appearance-scope); HelpTip and menu popovers are closed
 * surfaces, not cards of the column. Before/after captures of the
 * profile (tabs, bare mascot, condensed bar):
 * docs/screenshots/bot-profile-tabs (#2969). */
const OUT_OF_SCOPE = "[data-mascot-hero], [data-bot-profile-section='appearance'], [aria-label][data-bot-profile-appearance], [data-bot-profile-appearance-toggle], [data-mascot-play], [data-mascot-move-list], .popover-surface, [role='dialog']:not([data-bot-page-modal]), [role='menu'], [role='listbox']";
const inScope = (node: Element) => !node.closest(OUT_OF_SCOPE) && !node.matches(OUT_OF_SCOPE);

const describeNode = (node: Element) => {
  const attrs = Array.from(node.attributes).filter((a) => a.name.startsWith("data-") || a.name === "aria-label").map((a) => `${a.name}="${a.value}"`).join(" ");
  const section = node.closest("[data-bot-profile-section]")?.getAttribute("data-bot-profile-section") ?? "?";
  return `${section}: <${node.tagName.toLowerCase()} ${attrs}> class="${node.className}"`;
};

describe("bot profile page V6: rows, sub-pages and plain cards", () => {
  it("every tab and sub-page is one column; no section is split in two", async () => {
    await mount("en");
    for (const view of VIEWS) {
      const node = await column(view);
      // #4420: the reference's reading width; #4470: a sub-page is a modal, large or medium (BOT_PAGE_MODAL.size)
      expect(node.className, viewName(view)).toMatch("tab" in view ? /max-w-\[920px\]/ : /w-\[min\((900|720)px,calc\(var\(--dialog-width\)-40px\)\)\]/);
      expect(node.querySelector("[data-bot-profile-column-side]")).toBeNull();
      expect(scope(node, view), viewName(view)).not.toBeNull();
      for (const panel of Array.from(node.querySelectorAll("[role='tabpanel']"))) expect(panel.className).not.toMatch(/grid-cols-2/);
    }
  });

  it("lets the advanced row wrap its explanation and value on narrow screens", async () => {
    await mount("fr");
    const row = (await home("general")).querySelector('[data-bot-profile-subpage-open="advanced"]')!;
    expect(row.querySelector("[data-bot-profile-state]")?.classList.contains("truncate")).toBe(false);
    expect(row.querySelector("[data-bot-profile-value]")?.classList.contains("truncate")).toBe(false);
  });

  it("regression #4470: each row opens its sub-page as a modal over the page (title, intro), Escape closes it and the focus returns to the row", async () => {
    await mount("en");
    for (const tab of BOT_PROFILE_TABS) {
      const rows = Array.from((await home(tab)).querySelectorAll<HTMLElement>("[data-bot-profile-subpage-open]")).map((row) => row.getAttribute("data-bot-profile-subpage-open") as BotProfileSubPage);
      for (const id of rows) {
        const node = await home(tab);
        const row = node.querySelector<HTMLElement>(`[data-bot-profile-subpage-open="${id}"]`)!;
        expect(row.getAttribute("aria-haspopup"), `row ${id} says it opens a dialog`).toBe("dialog");
        row.focus();
        await click(row, `row ${id}`);
        // a modal over the page, never a page in its place: the tabs and the row stay under it
        const modal = document.querySelector<HTMLElement>(`[data-bot-page-modal="page-${id}"]`);
        expect(modal, `the modal of ${id}`).not.toBeNull();
        expect(modal!.getAttribute("role")).toBe("dialog");
        expect(modal!.getAttribute("aria-modal")).toBe("true");
        expect(host.contains(modal), `${id} is portalled over the page`).toBe(false);
        expect(node.querySelector("[role='tablist']"), `the tabs stay under ${id}`).not.toBeNull();
        expect(node.querySelector(`[data-bot-profile-subpage-open="${id}"]`), `the row stays under ${id}`).toBe(row);
        expect(node.querySelector("[data-bot-profile-subpage]"), `nothing of ${id} in the column`).toBeNull();
        expect(host.querySelector("[data-bot-profile-back]"), `no link back for ${id}`).toBeNull();
        // the reference's header: the title then its intro, and the close
        const title = modal!.querySelector<HTMLElement>("[data-bot-page-modal-header] h2")!;
        expect(title.textContent).toBe(t(`botProfile.v6.page.${id}.title` as never));
        expect(modal!.getAttribute("aria-labelledby")).toBe(title.id);
        expect(modal!.querySelector("[data-bot-page-modal-header] p")?.textContent).toBe(t(`botProfile.v6.page.${id}.intro` as never));
        expect(modal!.querySelector("[data-dialog-close]"), `close of ${id}`).not.toBeNull();
        expect(modal!.querySelector(`[data-bot-profile-subpage="${id}"]`), `the cards of ${id}`).not.toBeNull();
        expect(modal!.contains(document.activeElement), `the focus is in ${id}`).toBe(true);
        // Escape closes the modal only: the page stays, the focus returns to the row
        await act(async () => { modal!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
        await settle();
        expect(document.querySelector("[data-bot-page-modal]"), `${id} closed`).toBeNull();
        expect(host.querySelector("[data-persona-modal]"), `the page stays after ${id}`).not.toBeNull();
        expect(document.activeElement?.getAttribute("data-bot-profile-subpage-open"), `focus back on row ${id}`).toBe(id);
      }
    }
    // General: the rows that open a page (the channels and the accounts are
    // cards in place, #3398; Shared with is under More); Knowledge has no row
    // (M-20261119-081: no Its work, the folder is in place).
    expect(Array.from((await home("general")).querySelectorAll("[data-bot-profile-subpage-open]")).map((row) => row.getAttribute("data-bot-profile-subpage-open"))).toEqual(
      ["model", "beforeActing", "rules", "actsAlone", "voice", "advanced", "versions"],
    );
    expect(Array.from((await home("knowledge")).querySelectorAll("[data-bot-profile-subpage-open]"))).toEqual([]);
  });

  it("no bordered card, framed field or underlined link inside the column of any view", async () => {
    await mount("en");
    const hits: string[] = [];
    for (const view of VIEWS) {
      const panel = scope(await column(view), view);
      for (const el of Array.from(panel.querySelectorAll("*"))) {
        if (!inScope(el)) continue;
        const cls = typeof el.className === "string" ? el.className : "";
        if (SMELL.test(cls)) hits.push(`${viewName(view)} / ${describeNode(el)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("every section of the editor is still on the page, named, as a plain card", async () => {
    await mount("en");
    const seen = new Set<string>();
    const views: Array<[View, readonly string[]]> = [
      ...BOT_PROFILE_SUBPAGES.map((page): [View, readonly string[]] => [{ page }, BOT_PROFILE_SUBPAGE_SECTIONS[page]]),
      // the cards in place; Slack is not offered by this stand-in server
      [{ tab: "general" }, BOT_PROFILE_CARD_SECTIONS.accounts],
      // M-20261119-081: To review and the Bot folder in place on Knowledge (the skills in the folder's modal, below)
      [{ tab: "knowledge" }, BOT_PROFILE_CARD_SECTIONS.folder.filter((id) => id !== "skills")],
      [{ tab: "stats" }, ["usage"]],
    ];
    for (const [view, ids] of views) {
      const node = await column(view);
      for (const id of ids) {
        const section = node.querySelector<HTMLElement>(`[data-bot-profile-section="${id}"]`);
        expect(section, `section ${id} on ${viewName(view)}`).not.toBeNull();
        expect(section!.getAttribute("aria-label")?.trim(), `section ${id} is named`).toBeTruthy();
        expect(section!.querySelector("[data-settings-group], [data-settings-card], [data-bot-profile-row], section"), `section ${id} renders a card`).not.toBeNull();
        seen.add(id);
      }
    }
    // the Skills card: the modal a link to it opens over Knowledge (the folder's "..." > Skills opens the same)
    await home("knowledge");
    await act(async () => { dispatch({ type: "personaEditorSection", section: "skills" } as never); });
    await settle();
    const skills = document.querySelector<HTMLElement>('[data-bot-page-modal="skills"] [data-bot-profile-section="skills"]');
    expect(skills, "section skills in its modal").not.toBeNull();
    expect(skills!.getAttribute("aria-label")?.trim()).toBeTruthy();
    seen.add("skills");
    expect([...seen].sort()).toEqual(["access", "files", "history", "model", "permissions", "rules", "skills", "soul", "summary", "usage", "voice", "worksOn"]);
  });

  it("names every section and sub-page in French too", async () => {
    await mount("fr");
    const labels: string[] = [];
    for (const view of VIEWS) {
      const node = await column(view);
      for (const section of Array.from(node.querySelectorAll("[data-bot-profile-section]"))) labels.push(`${section.getAttribute("data-bot-profile-section")}=${section.getAttribute("aria-label") ?? ""}`);
    }
    const named = labels.map((label) => label.slice(label.indexOf("=") + 1));
    expect(named).toContain(t("botSettings.nav.rules"));
    // M-20261119-081: the skills are in the Bot folder's modal; the folder is named in place
    expect(named).toContain(t("botSettings.nav.files"));
    expect(named).toContain(t("botSettings.nav.history"));
    expect(labels.filter((label) => label.endsWith("="))).toEqual([]);
    expect(named).not.toContain("Skills");
    const general = await home("general");
    expect(general.textContent).toContain("Avant d'agir");
    expect(general.textContent).toContain("Accès");
    expect(general.textContent, "the group is not named as accounts (#4075)").not.toContain("Comptes du bot");
  });

  it("one option in one place: who pays, sharing, usage, changes and the Plugins link render once on the whole page", async () => {
    await mount("en");
    const where = new Map<string, string[]>();
    const note = (selector: string, at: string) => where.set(selector, [...(where.get(selector) ?? []), at]);
    const selectors = [
      "[data-bot-payer]",
      "[data-bot-profile-share-open]",
      "[data-bot-profile-share]",
      "[data-bot-profile-section='usage']",
      "[data-bot-profile-section='history']",
      "[data-bot-profile-section='sharing']",
      "[data-manage-in-connect-apps]",
      "[data-sharing-permission]",
    ];
    for (const view of VIEWS) {
      const node = await column(view);
      const panel = scope(node, view);
      for (const selector of selectors) for (const el of Array.from(panel.querySelectorAll(selector))) if (inScope(el)) note(selector, viewName(view));
      if (viewName(view) === "tab:general") {
        const page = host.querySelector<HTMLElement>("[data-persona-modal]")!;
        for (const selector of selectors) for (const el of Array.from(page.querySelectorAll(selector))) if (inScope(el) && !el.closest("[data-bot-profile-panel]")) note(selector, "banner");
      }
    }
    const at = (selector: string) => where.get(selector) ?? [];
    expect(at("[data-bot-payer]"), "who pays").toEqual(["page:model"]);
    expect(at("[data-bot-profile-share-open]"), "no Manage pill of People and groups (owner 2026-11-19)").toEqual([]);
    expect(at("[data-bot-profile-share]"), "the Share button of the banner").toEqual(["banner"]);
    expect(at("[data-bot-profile-section='usage']"), "usage").toEqual(["tab:stats"]);
    expect(at("[data-bot-profile-section='history']"), "changes").toEqual(["page:versions"]);
    expect(at("[data-bot-profile-section='sharing']"), "no Shared with section on the page").toEqual([]);
    expect(at("[data-manage-in-connect-apps]").length, "Manage in Plugins").toBeLessThanOrEqual(1);
    expect(at("[data-sharing-permission]"), "the people list lives in the Share popover only").toEqual([]);
  });
});

// #3398: General is section cards with their controls in place, as the
// reference app: the channel rows and the accounts with their Add button sit
// on the tab, a channel the server does not offer is not drawn, a sub-page
// opens with the focus on its link back, and Escape with a menu of the page
// open closes the menu only.
describe("bot profile page: General cards in place (#3398)", () => {
  const general = async () => (await home("general")).querySelector<HTMLElement>('[data-bot-profile-panel="general"]')!;

  it("draws the channel rows and the accounts with their Add button on the tab", async () => {
    await mount("en");
    const panel = await general();
    const channels = panel.querySelector<HTMLElement>('[data-settings-group="bot-profile-channels"]');
    expect(channels, "the Channels card on General").not.toBeNull();
    expect(channels!.querySelector('[data-bot-profile-row="reachMe"] [data-bot-profile-action="reachMe"]'), "Reach me with its button").not.toBeNull();
    const accounts = panel.querySelector<HTMLElement>('[data-settings-group="bot-profile-accounts"]');
    expect(accounts, "the Access card on General").not.toBeNull();
    expect(accounts!.querySelector("[data-bot-profile-add]"), "the Add button").not.toBeNull();
    // the owner 2026-11-19: the engine is Settings > Model's, not a row of Access
    expect(accounts!.querySelector('[data-bot-profile-row="engine"]'), "no engine row in Access").toBeNull();
    expect(accounts!.querySelector('[data-bot-profile-action="engine"]'), "no engine Manage in Access").toBeNull();
    expect(panel.querySelector('[data-bot-profile-subpage-open="model"]'), "the Model row opens the engine page").not.toBeNull();
    expect(panel.textContent).not.toContain("What it can use");
    // #4470: a channel's Manage opens its settings in a modal over the page
    const reachButton = channels!.querySelector<HTMLElement>('[data-bot-profile-action="reachMe"]')!;
    reachButton.focus();
    await click(reachButton, "Reach me");
    expect(host.querySelector("[data-bot-profile-subpage]")).toBeNull();
    expect(panel.querySelector("[data-bot-reach-me]"), "nothing unfolds in place").toBeNull();
    const reachModal = document.querySelector<HTMLElement>('[data-bot-page-modal="channel-reachMe"]');
    expect(reachModal, "Reach me's modal").not.toBeNull();
    expect(reachModal!.querySelector("h2")?.textContent).toBe(t("botPanel.reachMe.label"));
    expect(reachModal!.querySelector("[data-bot-reach-me]"), "Reach me's settings in the modal").not.toBeNull();
    await act(async () => { reachModal!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(document.querySelector("[data-bot-page-modal]")).toBeNull();
    expect(document.activeElement).toBe(reachButton);
    // #5445: collaborators stay on Settings; notify me leads Notifications
    const settings = panel.querySelector<HTMLElement>('[data-settings-group="bot-profile-group-settings"]')!;
    const settingsSwitches = Array.from(settings.querySelectorAll("[role='switch']")).map((node) => node.getAttribute("aria-label"));
    expect(settingsSwitches).toEqual([t("botPanel.routines.collaboratorsCreate")]);
    const notifications = panel.querySelector<HTMLElement>('[data-settings-group="bot-profile-notifications"]')!;
    expect(notifications).not.toBeNull();
    expect(notifications.querySelector(`[role='switch'][aria-label="${t("botPanel.voice.notifyHelp")}"]`)).not.toBeNull();
  });

  it("offers a person alone no collaborators switch and no sharing words (#4360)", async () => {
    await mount("en", false);
    const panel = await home("general");
    const settings = panel.querySelector<HTMLElement>('[data-settings-group="bot-profile-group-settings"]')!;
    const settingsSwitches = Array.from(settings.querySelectorAll("[role='switch']")).map((node) => node.getAttribute("aria-label"));
    expect(settingsSwitches).not.toContain(t("botPanel.routines.collaboratorsCreate"));
    expect(settingsSwitches).not.toContain(t("botPanel.voice.notifyHelp"));
    expect(panel.querySelector(`[role='switch'][aria-label="${t("botPanel.voice.notifyHelp")}"]`)).not.toBeNull();
    expect(panel.textContent).not.toContain(t("botPanel.routines.collaboratorsCreate"));
    expect(panel.textContent).not.toContain(t("botSettings.sharing.empty"));
    // one person signs in: the bot has nobody to be seen by, and Shared with is no row anywhere
    expect(panel.querySelector('[data-bot-profile-subpage-open="sharing"]')).toBeNull();
    expect(panel.textContent).not.toContain("Shared with");
  });

  it("draws no team chat row where the server offers no Slack link, and keeps it where it does", async () => {
    await mount("fr");
    const panel = await general();
    expect(panel.querySelector('[data-bot-profile-row="slack"]')).toBeNull();
    expect(panel.querySelector("[data-slack-logo]")).toBeNull();
    expect(panel.textContent).not.toContain("Non offert ici");
    act(() => root.unmount());
    host.remove();
    slackAnswer = { available: true, managementUrl: "https://admin.example.test/slack?bot=b1" };
    await mount("en");
    expect((await general()).querySelector('[data-bot-profile-row="slack"] [data-bot-profile-action="slack"]')).not.toBeNull();
  });

  it("moves the switches out of Routines and Voice: each option in one place", async () => {
    await mount("en");
    const routines = await column({ page: "routines" });
    expect(Array.from(routines.querySelectorAll("[role='switch']")).map((node) => node.getAttribute("aria-label"))).not.toContain(t("botPanel.routines.collaboratorsCreate"));
    expect(routines.textContent).not.toContain(t("botPanel.routines.collaboratorsCreate"));
    const voice = await column({ page: "voice" });
    expect(voice.querySelector(`[role='switch'][aria-label="${t("botPanel.voice.notifyHelp")}"]`)).toBeNull();
  });

  it("Escape with the Add menu open closes the menu and leaves the profile open", async () => {
    await mount("en");
    const add = (await general()).querySelector<HTMLElement>("[data-bot-profile-add]")!;
    await click(add, "Add");
    expect(document.querySelector("[role='menu']"), "the Add menu").not.toBeNull();
    await act(async () => {
      add.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await settle();
    expect(document.querySelector("[role='menu']"), "the menu closed").toBeNull();
    expect(host.querySelector("[data-bot-profile-page]"), "the profile stays open").not.toBeNull();
    // a second Escape, with nothing open, closes the profile as before
    await act(async () => {
      add.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await settle();
    expect(host.querySelector("[data-bot-profile-page]")).toBeNull();
  });

  // the owner 2026-11-19 [M-20261119-023]: Appearance is the header mascot's modal, not a tab;
  // Personality, Shared with and the engine row of Access are gone from General.
  // [M-20261125-063] Appearance was a modal holding the old tab's editor; the mock-up the owner validated makes it the
  // mascot picker, a panel that "pop directement sous la mascotte", with no window. What opens it is unchanged.
  it("Appearance is the mascot picker opened under the header mascot (tooltip, hand cursor, aria-label), not a tab", async () => {
    await mount("en");
    const panel = await home("general");
    expect(host.querySelector('[data-bot-profile-tab="appearance"]'), "no Appearance tab").toBeNull();
    const mascot = host.querySelector<HTMLElement>("[data-bot-profile-hero] button[data-mascot-stage]");
    expect(mascot, "the header mascot is a button").not.toBeNull();
    expect(mascot!.getAttribute("aria-label")).toBe(t("botProfile.tab.appearance"));
    expect(mascot!.getAttribute("title")).toBe(t("botProfile.tab.appearance"));
    expect(mascot!.className).toContain("cursor-pointer");
    // the rows that left General
    expect(panel.querySelector('[data-bot-profile-subpage-open="personality"]'), "no Personality row").toBeNull();
    expect(panel.querySelector('[data-bot-profile-subpage-open="sharing"]'), "no Shared with row").toBeNull();
    expect(panel.textContent).not.toContain(t("botProfile.v6.page.personality.desc"));
    expect(panel.textContent).not.toContain("Who can talk to it, who sets it up");
    mascot!.focus();
    await click(mascot, "the mascot");
    await until(() => document.querySelector("[data-mascot-picker-popover] [data-mascot-picker]"));
    expect(document.querySelector('[data-bot-page-modal="appearance"]'), "no window").toBeNull();
    const panel2 = document.querySelector<HTMLElement>("[data-mascot-picker-popover]");
    expect(panel2, "the picker's panel").not.toBeNull();
    expect(panel2!.getAttribute("role")).toBe("dialog");
    expect(panel2!.getAttribute("aria-label")).toBe(t("botProfile.tab.appearance"));
    // the picker in place of the old tab's editor: Bot / Characters, its grid, its colours, Reset. Generate and Upload are gone (#6416).
    expect(panel2!.querySelectorAll("[data-mascot-picker-tab]").length, "Bot and Characters only").toBe(2);
    expect([...panel2!.querySelectorAll("[data-mascot-picker-tab]")].map((tab) => tab.getAttribute("data-mascot-picker-tab"))).toEqual(["bot", "characters"]);
    expect(panel2!.querySelector('[data-mascot-picker-tab="generate"], [data-mascot-picker-tab="upload"], [data-mascot-add]')).toBeNull();
    expect(panel2!.querySelector("[data-mascot-cell]"), "the grid").not.toBeNull();
    expect(panel2!.querySelector("[data-mascot-picker-colors]"), "the colours").not.toBeNull();
    expect(panel2!.querySelector("[data-mascot-picker-reset]"), "Reset").not.toBeNull();
    expect(document.querySelector("[data-appearance-pane], [data-appearance-reset]"), "nothing of the old editor").toBeNull();
    expect(panel2!.contains(document.activeElement) || document.activeElement === document.body, "focus in the panel").toBe(true);
    await act(async () => { panel2!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(document.querySelector("[data-mascot-picker-popover]"), "Escape closed it").toBeNull();
    expect(document.activeElement, "focus back on the mascot").toBe(mascot);
    expect(host.querySelector("[data-bot-profile-page]"), "the page stays").not.toBeNull();
  });

  // #5384, the review of #5389: the mascot is the picker's preview, turned by hand. A double click on a turned
  // mascot brings it back to the front, as Reset view does, and leaves the picker as it was: each of its two
  // clicks opened or closed the picker, which came back mounted anew on Shapes. The second review of #5389: the
  // Reset view button sits beside the mascot, outside the picker's anchor and panel, so its press was a press
  // outside and closed the picker; it is the mascot's own control and leaves the picker as it was too.
  describe("bringing the turned header mascot back to the front", () => {
    // reduced motion: the drawing holds still between two events, so the page settles (the way back is immediate)
    const shape = { ...completeMascotLook({ character: "shape", shape: "cup" } as MascotLook), motion: "reduced" } as MascotLook;
    beforeAll(async () => { await loadAllBakedStills(); });
    const stage = () => host.querySelector<HTMLElement>("[data-bot-profile-hero] button[data-mascot-stage]")!;
    const viewOf = () => stage().querySelector("[data-shape]")?.getAttribute("data-shape-view") ?? null;
    const popover = () => document.querySelector<HTMLElement>("[data-mascot-picker-popover]");
    const send = async (type: string, detail: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: 100, button: 0, detail });
      if (type.startsWith("pointer")) Object.defineProperty(event, "pointerId", { value: 1 });
      await act(async () => { stage().dispatchEvent(event); });
    };
    /** What a browser sends for a double click, and whether the picker was there after each event. */
    const doubleClick = async () => {
      const seen: boolean[] = [];
      for (const detail of [1, 2]) {
        for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
          await send(type, detail);
          seen.push(popover() !== null);
        }
      }
      await send("dblclick", 2);
      seen.push(popover() !== null);
      return seen;
    };
    const turn = async () => {
      await act(async () => { stage().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
      expect(viewOf()).toBe("0.2 0");
    };
    /** Past any click still held. */
    const wait = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 500)); });

    it("G06: a double click, picker closed: the mascot faces front again and the picker never opens", async () => {
      await mount("en", true, shape);
      await home("general");
      await turn();
      expect(popover()).toBeNull();
      expect(await doubleClick(), "the picker after each event").not.toContain(true);
      await wait();
      await settle();
      expect(viewOf(), "back to the front").toBeNull();
      expect(popover(), "the picker stays closed").toBeNull();
    });

    it("G07: a double click, picker open on Characters: the mascot faces front again and the same picker stays, on Characters", async () => {
      await mount("en", true, shape);
      await home("general");
      await click(stage(), "the mascot");
      await until(() => document.querySelector("[data-mascot-picker-popover] [data-mascot-picker]"));
      await click(popover()!.querySelector<HTMLElement>('[data-mascot-picker-tab="characters"]'), "the Characters tab");
      const picker = popover()!.querySelector<HTMLElement>("[data-mascot-picker]")!;
      const selected = () => popover()?.querySelector('[data-mascot-picker-tab][aria-selected="true"]')?.getAttribute("data-mascot-picker-tab");
      expect(selected()).toBe("characters");
      await turn();
      expect(await doubleClick(), "the picker after each event").not.toContain(false);
      await wait();
      await settle();
      expect(viewOf(), "back to the front").toBeNull();
      expect(popover()?.querySelector("[data-mascot-picker]"), "the same picker, never mounted anew").toBe(picker);
      expect(selected(), "still on Characters").toBe("characters");
    });

    /** What a browser sends for a press and a click, and whether the picker was there after each event. */
    const press = async (node: HTMLElement) => {
      const seen: boolean[] = [];
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: 100, button: 0, detail: 1 });
        if (type.startsWith("pointer")) Object.defineProperty(event, "pointerId", { value: 1 });
        await act(async () => { node.dispatchEvent(event); });
        seen.push(popover() !== null);
      }
      return seen;
    };
    const openOnCharacters = async () => {
      await mount("en", true, shape);
      await home("general");
      await click(stage(), "the mascot");
      await until(() => document.querySelector("[data-mascot-picker-popover] [data-mascot-picker]"));
      await click(popover()!.querySelector<HTMLElement>('[data-mascot-picker-tab="characters"]'), "the Characters tab");
      await turn();
      return popover()!.querySelector<HTMLElement>("[data-mascot-picker]")!;
    };
    const selected = () => popover()?.querySelector('[data-mascot-picker-tab][aria-selected="true"]')?.getAttribute("data-mascot-picker-tab");

    it("the Reset view button, picker open on Characters: the mascot faces front again and the same picker stays, on Characters", async () => {
      const picker = await openOnCharacters();
      expect(selected()).toBe("characters");
      const reset = host.querySelector<HTMLButtonElement>("[data-bot-profile-hero] [data-mascot-turn-reset]");
      expect(reset, "the Reset view button").not.toBeNull();
      expect(reset!.hidden, "shown while the mascot is turned").toBe(false);
      expect(stage().contains(reset), "beside the mascot, not in its button").toBe(false);
      expect(await press(reset!), "the picker after each event").not.toContain(false);
      await wait();
      await settle();
      expect(viewOf(), "back to the front").toBeNull();
      expect(popover()?.querySelector("[data-mascot-picker]"), "the same picker, never mounted anew").toBe(picker);
      expect(selected(), "still on Characters").toBe("characters");
    });

    it("G40: a press outside the mascot, its Reset view button and the picker still closes the picker, the mascot left turned", async () => {
      await openOnCharacters();
      const outside = host.querySelector<HTMLElement>("[data-bot-profile-page]")!;
      expect(outside.closest("[data-mascot-turn], [data-mascot-picker-popover]"), "outside both").toBeNull();
      const seen = await press(outside);
      expect(seen[0], "closed at the press").toBe(false);
      await settle();
      expect(popover(), "the picker is closed").toBeNull();
      expect(viewOf(), "still turned").toBe("0.2 0");
    });

    // The gesture table of docs/mascots.md ("Turned by hand: every gesture"), the rows about the picker, the page
    // and the focus, on the real page. Each test is one row, named by its id. Escape closes what it closed before
    // the mascot was turned by hand, only when the mascot has nothing to cancel [D-20261119-031].
    describe("the gesture table", () => {
      const page = () => host.querySelector<HTMLElement>("[data-bot-profile-page]");
      const resetButton = () => host.querySelector<HTMLButtonElement>("[data-bot-profile-hero] [data-mascot-turn-reset]")!;
      const pickerNode = () => popover()?.querySelector<HTMLElement>("[data-mascot-picker]") ?? null;
      const closed = async () => { await mount("en", true, shape); await home("general"); };
      const opened = async () => {
        await closed();
        stage().focus();
        await click(stage(), "the mascot");
        await until(() => pickerNode());
        return pickerNode()!;
      };
      /** Where the browser has the focus: a focused element that hides loses it to the body. */
      const focused = () => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement) || !active.isConnected || active.closest("[hidden]")) return document.body;
        return active;
      };
      /** A key pressed wherever the focus is. */
      const keyPress = async (name: string) => {
        const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
        await act(async () => { focused().dispatchEvent(event); });
        await settle();
        return event;
      };
      const at = async (node: HTMLElement, type: string, x: number, y: number) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, detail: 1 });
        if (type.startsWith("pointer")) Object.defineProperty(event, "pointerId", { value: 1 });
        await act(async () => { node.dispatchEvent(event); });
      };
      /** A press on the mascot dragged 50 px across and 20 px up, then let go over `end`; what the picker was after each event. */
      const drag = async (end: HTMLElement = stage()) => {
        const seen: boolean[] = [];
        const step = async (node: HTMLElement, type: string, x: number, y: number) => { await at(node, type, x, y); seen.push(popover() !== null); };
        // a press on a button gives it the focus (Chromium)
        stage().focus();
        await step(stage(), "pointerdown", 100, 100);
        await step(stage(), "pointermove", 120, 95);
        await step(stage(), "pointermove", 150, 80);
        // the mascot holds the pointer once the drag began: its release comes to it, and the click to what is under the pointer
        await act(async () => {
          const up = new MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: 150, clientY: 80, button: 0 });
          Object.defineProperty(up, "pointerId", { value: 1 });
          stage().dispatchEvent(up);
          end.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 150, clientY: 80, button: 0, detail: 1 }));
        });
        seen.push(popover() !== null);
        await settle();
        seen.push(popover() !== null);
        return seen;
      };
      /** A real press on the Reset view button: it takes the focus, then the click. */
      const pressReset = async () => {
        const button = resetButton();
        const seen: boolean[] = [];
        for (const type of ["pointerdown", "mousedown"]) { await at(button, type, 100, 100); seen.push(popover() !== null); }
        button.focus();
        for (const type of ["pointerup", "mouseup", "click"]) { await at(button, type, 100, 100); seen.push(popover() !== null); }
        await settle();
        return seen;
      };

      it("G01: a click on the mascot facing front, picker closed, opens the picker at once", async () => {
        await closed();
        await act(async () => { stage().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); });
        expect(host.querySelector("[data-bot-profile-picker-open]"), "open with the click, no wait").not.toBeNull();
        await until(() => pickerNode());
        expect(pickerNode()).not.toBeNull();
        expect(viewOf()).toBeNull();
      });

      it("G02: a click on the mascot facing front, picker open, closes the picker at once", async () => {
        await opened();
        await act(async () => { stage().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); });
        expect(popover()).toBeNull();
        expect(page(), "the page stays").not.toBeNull();
      });

      it("G03: a click on a turned mascot, picker closed, opens the picker once no second click came; the mascot stays turned", async () => {
        await closed();
        await turn();
        await act(async () => { stage().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); });
        expect(host.querySelector("[data-bot-profile-picker-open]"), "held: it may be a double click").toBeNull();
        await wait();
        await until(() => pickerNode());
        expect(pickerNode()).not.toBeNull();
        expect(viewOf()).toBe("0.2 0");
      });

      it("G04: a click on a turned mascot, picker open, closes the picker once no second click came; the mascot stays turned", async () => {
        await opened();
        await turn();
        await act(async () => { stage().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); });
        expect(popover(), "held: it may be a double click").not.toBeNull();
        await wait();
        await settle();
        expect(popover()).toBeNull();
        expect(viewOf()).toBe("0.2 0");
        expect(page()).not.toBeNull();
      });

      it("G05: a double click on the mascot facing front is two clicks, as before: the picker opens and closes", async () => {
        await closed();
        const seen = await doubleClick();
        // after the first click the picker is there, after the second it is gone
        expect(seen[4], "open after the first click").toBe(true);
        expect(seen[9], "closed after the second").toBe(false);
        await wait();
        await settle();
        expect(popover()).toBeNull();
        expect(viewOf()).toBeNull();
        expect(page()).not.toBeNull();
      });

      it("G09: a drag turns the mascot by the site's figures and opens nothing", async () => {
        await closed();
        expect(await drag(), "the picker after each event").not.toContain(true);
        // 50 px across is 0.55 rad, 20 px up is 0.18 rad
        expect(viewOf()).toBe("0.55 0.18");
        expect(page()).not.toBeNull();
      });

      it("G10: a drag with the picker open turns the mascot and leaves the same picker, let go on the mascot, over the panel or outside", async () => {
        const picker = await opened();
        expect(await drag(), "let go on the mascot").not.toContain(false);
        expect(viewOf()).toBe("0.55 0.18");
        expect(await drag(popover()!), "let go over the panel").not.toContain(false);
        expect(await drag(page()!), "let go outside").not.toContain(false);
        expect(pickerNode(), "never mounted anew").toBe(picker);
      });

      it("G13: a drag begun outside and ended on the mascot closes the picker at its press and turns nothing", async () => {
        await opened();
        await at(page()!, "pointerdown", 600, 500);
        await at(stage(), "pointermove", 150, 80);
        await at(stage(), "pointerup", 150, 80);
        await settle();
        expect(popover()).toBeNull();
        expect(viewOf()).toBeNull();
      });

      for (const name of ["Home", "0", "Escape"]) {
        const id = name === "Home" ? "G17" : name === "0" ? "G18" : "G19";
        it(`${id}: ${name} on a turned mascot, picker open, brings it back; the same picker and the page stay`, async () => {
          const picker = await opened();
          stage().focus();
          await turn();
          expect((await keyPress(name)).defaultPrevented).toBe(true);
          expect(viewOf()).toBeNull();
          expect(pickerNode()).toBe(picker);
          expect(page()).not.toBeNull();
          expect(document.activeElement).toBe(stage());
        });
      }

      it("G20: Escape on a turned mascot, picker closed, brings it back and the page stays; Home and 0 too", async () => {
        await closed();
        stage().focus();
        for (const name of ["Escape", "Home", "0"]) {
          await turn();
          expect((await keyPress(name)).defaultPrevented, name).toBe(true);
          expect(viewOf(), name).toBeNull();
          expect(page(), name).not.toBeNull();
          expect(popover(), name).toBeNull();
        }
      });

      it("G21: Escape on the mascot facing front, picker open, closes the picker; the page stays and the focus is on the mascot", async () => {
        await opened();
        stage().focus();
        await keyPress("Escape");
        expect(popover()).toBeNull();
        expect(page()).not.toBeNull();
        expect(document.activeElement).toBe(stage());
      });

      it("G22: Escape on the mascot facing front, picker closed, nothing previewed, closes the page as before", async () => {
        await closed();
        stage().focus();
        await keyPress("Escape");
        expect(page()).toBeNull();
      });

      it("G25: Escape on a mascot that previews a state drops the preview; the picker and the page stay, and the next Escape is theirs", async () => {
        const picker = await opened();
        stage().focus();
        await keyPress("5");
        expect(stage().querySelector("[data-shape]")?.getAttribute("data-agent-state")).toBe("blocked");
        await keyPress("Escape");
        expect(stage().querySelector("[data-shape]")?.getAttribute("data-agent-state")).not.toBe("blocked");
        expect(pickerNode()).toBe(picker);
        expect(page()).not.toBeNull();
        await keyPress("Escape");
        expect(popover()).toBeNull();
        expect(page()).not.toBeNull();
      });

      it("G30: the Reset view button, picker open: the mascot faces front, the same picker stays, the focus is on the mascot", async () => {
        const picker = await opened();
        await turn();
        expect(await pressReset(), "the picker after each event").not.toContain(false);
        expect(viewOf()).toBeNull();
        expect(pickerNode()).toBe(picker);
        expect(focused(), "the focus is on the mascot").toBe(stage());
      });

      it("G32: after the Reset view button, picker open, Escape closes the picker and the page stays; the next Escape closes the page", async () => {
        await opened();
        await turn();
        await pressReset();
        await keyPress("Escape");
        expect(page(), "the page stays").not.toBeNull();
        expect(popover(), "the picker closed").toBeNull();
        expect(focused()).toBe(stage());
        await keyPress("Escape");
        expect(page()).toBeNull();
      });

      it("G33: after the Reset view button, picker closed, the focus is on the mascot and Escape does what it does on the mascot", async () => {
        await closed();
        await turn();
        expect(await pressReset()).not.toContain(true);
        expect(viewOf()).toBeNull();
        expect(focused()).toBe(stage());
        // a key of the mascot still works: the focus did not fall to the top of the document
        await keyPress("ArrowRight");
        expect(viewOf()).toBe("0.2 0");
        await keyPress("Escape");
        expect(viewOf()).toBeNull();
        expect(page(), "it had something to cancel").not.toBeNull();
      });

      it("G36: Escape from the focused Reset view button brings the mascot back and closes nothing, picker open or closed", async () => {
        const picker = await opened();
        await turn();
        resetButton().focus();
        expect((await keyPress("Escape")).defaultPrevented).toBe(true);
        expect(viewOf()).toBeNull();
        expect(pickerNode()).toBe(picker);
        expect(page()).not.toBeNull();
        expect(focused()).toBe(stage());
        // picker closed
        await keyPress("Escape");
        expect(popover()).toBeNull();
        await turn();
        resetButton().focus();
        await keyPress("Escape");
        expect(viewOf()).toBeNull();
        expect(page(), "the page stays").not.toBeNull();
        expect(focused()).toBe(stage());
      });

      it("G47: a double click on the Reset view button, picker open: the mascot faces front and the same picker stays, on its tab", async () => {
        const picker = await openOnCharacters();
        const seen = await pressReset();
        // the button is gone (reduced motion: at once): the second click and the dblclick land on the mascot under it
        for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"]) {
          const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: 100, button: 0, detail: 2 });
          if (type.startsWith("pointer")) Object.defineProperty(event, "pointerId", { value: 1 });
          await act(async () => { stage().dispatchEvent(event); });
          seen.push(popover() !== null);
        }
        await wait();
        await settle();
        seen.push(popover() !== null);
        expect(seen, "the picker after each event").not.toContain(false);
        expect(viewOf()).toBeNull();
        expect(pickerNode(), "never mounted anew").toBe(picker);
        expect(selected()).toBe("characters");
        // picker closed: nothing opens
        await keyPress("Escape");
        expect(popover()).toBeNull();
        await turn();
        const closedSeen = await pressReset();
        for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"]) {
          const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: 100, button: 0, detail: 2 });
          if (type.startsWith("pointer")) Object.defineProperty(event, "pointerId", { value: 1 });
          await act(async () => { stage().dispatchEvent(event); });
          closedSeen.push(popover() !== null);
        }
        await wait();
        await settle();
        closedSeen.push(popover() !== null);
        expect(closedSeen, "the picker after each event, closed").not.toContain(true);
      });

      it("G48: a focus on the Reset view button when the mascot comes back by its own keys goes to the mascot; Escape then closes the picker and the page stays", async () => {
        await opened();
        await turn();
        // Home on the mascot, the focus already on the button (a Tab during the way back, in a browser that lets it land)
        resetButton().focus();
        await act(async () => { stage().dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })); });
        await settle();
        expect(viewOf()).toBeNull();
        expect(focused(), "not left on a hidden button, so not on the document").toBe(stage());
        await keyPress("Escape");
        expect(popover()).toBeNull();
        expect(page(), "the page stays").not.toBeNull();
      });

      it("G38: the picker closed by Escape from its panel gives the focus back to the mascot that opened it, turned or not", async () => {
        await opened();
        expect(popover()!.contains(document.activeElement), "the panel took the focus").toBe(true);
        await keyPress("Escape");
        expect(popover()).toBeNull();
        expect(document.activeElement).toBe(stage());
        expect(page()).not.toBeNull();
      });

      it("G39: Escape with the focus in the panel closes the picker and leaves a turned mascot turned", async () => {
        await opened();
        await turn();
        popover()!.focus();
        await keyPress("Escape");
        expect(popover()).toBeNull();
        expect(viewOf()).toBe("0.2 0");
        expect(page()).not.toBeNull();
      });
    });
  });


  // [M-20261125-063] the mascot picker under the mascot, where it was the mascot editor's modal
  it("regression M-20261119-081: General > Settings has an Appearance row after Model that opens the mascot picker", async () => {
    await mount("en");
    const panel = await home("general");
    const settings = panel.querySelector<HTMLElement>('[data-settings-group="bot-profile-group-settings"]')!;
    const rows = Array.from(settings.querySelectorAll<HTMLElement>("[data-bot-profile-row]")).map((row) => row.getAttribute("data-bot-profile-row"));
    expect(rows).toEqual(["page-model", "appearance", "page-beforeActing"]);
    const row = settings.querySelector<HTMLElement>('[data-bot-profile-row="appearance"]')!;
    expect(row.getAttribute("aria-haspopup")).toBe("dialog");
    expect(row.textContent).toContain(t("botProfile.tab.appearance"));
    expect(row.textContent).toContain(t("botProfile.v6.page.appearance.desc"));
    expect(row.querySelector("[data-bot-profile-value]")?.textContent, "what it wears").toBeTruthy();
    row.focus();
    await click(row, "the Appearance row");
    await until(() => document.querySelector("[data-mascot-picker-popover] [data-mascot-picker]"));
    const picker = document.querySelector<HTMLElement>("[data-mascot-picker-popover]");
    expect(picker, "the mascot picker").not.toBeNull();
    expect(picker!.querySelector("[data-mascot-picker-grid]")).not.toBeNull();
    expect(document.querySelector('[data-bot-page-modal="appearance"]'), "no window").toBeNull();
    await act(async () => { picker!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(document.querySelector("[data-mascot-picker-popover]"), "closed").toBeNull();
    expect(document.activeElement, "focus back on the row").toBe(row);
  });

  // M-20261119-082: the bot panel's gear opens the page on General, nothing over it
  it("regression M-20261119-082: a link to the overview (the bot panel's gear) opens the page with no modal over it", async () => {
    await mount("en");
    await act(async () => { dispatch({ type: "openPersonaEditor", botId: fixture.bot.id, section: "overview" } as never); });
    await settle();
    const page = host.querySelector<HTMLElement>("[data-persona-modal]")!;
    expect(page.getAttribute("data-bot-profile-tab-current")).toBe("general");
    expect(openModals(), "no modal").toEqual([]);
    expect(page.hasAttribute("data-bot-profile-modal-open")).toBe(false);
  });

  it("a link to Appearance opens the mascot picker; a link to Shared with opens the Share popover; Personality still opens from its link", async () => {
    await mount("en");
    await home("general");
    await act(async () => { dispatch({ type: "personaEditorSection", section: "appearance" } as never); });
    await settle();
    // [M-20261125-063] the picker under the mascot, no window: it has no close button, a link elsewhere puts it away
    expect(document.querySelector("[data-mascot-picker-popover]"), "the mascot picker").not.toBeNull();
    expect(document.querySelector('[data-bot-page-modal="appearance"]'), "no window").toBeNull();
    await act(async () => { dispatch({ type: "personaEditorSection", section: "sharing" } as never); });
    await settle();
    expect(host.querySelector("[data-bot-profile-share]")!.getAttribute("aria-expanded"), "the Share popover").toBe("true");
    expect(document.querySelector("[data-bot-share-popover]"), "its popover").not.toBeNull();
    expect(document.querySelector("[data-mascot-picker-popover]"), "the picker gave way to the Share popover").toBeNull();
    expect(host.querySelector('[data-bot-page-modal="page-sharing"]'), "no Shared with page").toBeNull();
    await act(async () => { dispatch({ type: "personaEditorSection", section: "soul" } as never); });
    await settle();
    expect(document.querySelector('[data-bot-page-modal="page-personality"]'), "Personality's page, from SOUL.md's link").not.toBeNull();
  });

  it("the engine of Settings > Model opens the page the removed Access engine row opened; the Share popover keeps who has access and the levels", async () => {
    await mount("en");
    const panel = await home("general");
    expect(panel.querySelector('[data-settings-group="bot-profile-accounts"] [data-bot-profile-row="engine"]')).toBeNull();
    await click(panel.querySelector<HTMLElement>('[data-bot-profile-subpage-open="model"]'), "Model row");
    expect(document.querySelector('[data-bot-page-modal="page-model"]'), "Model page").not.toBeNull();
    await click(document.querySelector<HTMLElement>('[data-bot-page-modal="page-model"] > [data-dialog-close]'), "close");
    await click(host.querySelector<HTMLElement>("[data-bot-profile-share]"), "Share");
    const popover = document.querySelector<HTMLElement>("[data-bot-share-popover]")!;
    expect(popover.querySelector("[data-bot-share-access]"), "who has access, with the levels (who sets it up)").not.toBeNull();
    // (Who can see it is for a served page with no organization: ShareBotButton.test.ts holds it)
  });

  it("Escape in a pill list inside Share closes the list only, then Share only, then the profile", async () => {
    // the viewer may change the grant: its level is a pill list
    grantsAnswer = { grants: [{ target: "user:pr_sam", kind: "user", label: "Sam Example", level: "use" }], administer: { any: true, teamIds: [], maxLevel: "manage", canAdd: true } };
    await mount("en");
    await home("general");
    const share = host.querySelector<HTMLElement>("[data-bot-profile-share]")!;
    await click(share, "Share");
    expect(share.getAttribute("aria-expanded"), "Share open").toBe("true");
    const level = document.querySelector<HTMLElement>('[data-grant="user:pr_sam"] [aria-haspopup="listbox"]');
    await click(level, "grant level");
    expect(document.querySelector("[role='listbox']"), "the level list").not.toBeNull();
    const escape = async (node: Element) => {
      await act(async () => { node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      await settle();
    };
    await escape(document.querySelector("[role='listbox'] [role='option']") ?? document.querySelector("[role='listbox']")!);
    expect(document.querySelector("[role='listbox']"), "the list closed").toBeNull();
    expect(share.getAttribute("aria-expanded"), "Share stays open").toBe("true");
    expect(host.querySelector("[data-bot-profile-page]")).not.toBeNull();
    await escape(level!);
    expect(share.getAttribute("aria-expanded"), "Share closed").toBe("false");
    expect(host.querySelector("[data-bot-profile-page]"), "the profile stays open").not.toBeNull();
    await escape(share);
    expect(host.querySelector("[data-bot-profile-page]"), "nothing open: Escape closes the profile").toBeNull();
  });

  it("a search for a switch that moved opens General at the Settings card, not Voice or Routines", async () => {
    await mount("en");
    const search = async (value: string) => {
      if (!host.querySelector("[data-persona-search]")) await click(host.querySelector<HTMLElement>("[data-bot-profile-search-toggle]"), "search");
      const input = host.querySelector<HTMLInputElement>("[data-persona-search]")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      return host.querySelector<HTMLElement>("[data-bot-profile-page]")!;
    };
    for (const [query, label, group] of [
      ["notifications", t("botPanel.voice.notifyHelp"), "bot-profile-notifications"],
      ["alerts", t("botPanel.voice.notifyHelp"), "bot-profile-notifications"],
      // #5445: brief search lands on Notifications, not When it acts alone
      ["background brief", t("brief.daily"), "bot-profile-notifications"],
      ["brief", t("brief.daily"), "bot-profile-notifications"],
      ["collaborators", t("botPanel.routines.collaboratorsCreate"), "bot-profile-group-settings"],
    ] as const) {
      await home("knowledge");
      const page = await search(query);
      expect(page.getAttribute("data-bot-profile-tab-current"), query).toBe("general");
      expect(page.getAttribute("data-bot-profile-subpage-current"), `${query}: no sub-page`).toBeNull();
      const card = page.querySelector<HTMLElement>(`[data-settings-group="${group}"]`)!;
      const hit = card.querySelector<HTMLElement>("[data-settings-search-hit]");
      expect(hit?.textContent, `${query}: the switch is marked`).toContain(label);
    }
  });

  // M-20261119-081: Routines has no row any more; a search still lands on Knowledge and Enter still opens it
  it("a search for routines shows Knowledge (no Routines row to mark), Enter opens it, and a short or generic query does not jump to General", async () => {
    await mount("en");
    const search = async (value: string) => {
      if (!host.querySelector("[data-persona-search]")) await click(host.querySelector<HTMLElement>("[data-bot-profile-search-toggle]"), "search");
      const input = host.querySelector<HTMLInputElement>("[data-persona-search]")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      return host.querySelector<HTMLElement>("[data-bot-profile-page]")!;
    };
    await home("general");
    const page = await search("routines");
    expect(page.getAttribute("data-bot-profile-tab-current")).toBe("knowledge");
    // #4470: typing marks the row and keeps the field; Enter opens the modal
    expect(page.getAttribute("data-bot-profile-subpage-current")).toBeNull();
    expect(page.querySelector('[data-bot-profile-subpage-open="routines"]'), "no Routines row").toBeNull();
    expect(document.activeElement).toBe(host.querySelector("[data-persona-search]"));
    await act(async () => { host.querySelector("[data-persona-search]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    expect(page.getAttribute("data-bot-profile-subpage-current")).toBe("routines");
    expect(document.querySelector('[data-bot-page-modal="page-routines"]')).not.toBeNull();
    for (const query of ["a", "m", "r", "me", "ion", "rate", "create", "créer"]) {
      await home("knowledge");
      // a sub-page's row may be marked (#4470); the two switches may not
      const settings = (await search(query)).querySelector<HTMLElement>('[data-settings-group="bot-profile-group-settings"] [data-settings-search-hit]:not([data-bot-profile-subpage-open])');
      expect(settings, `${query}: no switch of General is marked`).toBeNull();
    }
    for (const query of ["create", "créer"]) {
      await home("knowledge");
      expect((await search(query)).getAttribute("data-bot-profile-tab-current"), `${query} stays off General`).not.toBe("general");
    }
  });

  it("a link to the channels or the accounts opens the General tab at its card, no sub-page", async () => {
    await mount("en");
    await home("knowledge");
    await act(async () => { dispatch({ type: "personaEditorSection", section: "access" } as never); });
    await settle();
    const page = host.querySelector<HTMLElement>("[data-bot-profile-page]")!;
    expect(page.getAttribute("data-bot-profile-tab-current")).toBe("general");
    expect(page.getAttribute("data-bot-profile-subpage-current")).toBeNull();
    expect(page.querySelector('[data-settings-group="bot-profile-accounts"]')).not.toBeNull();
  });
});

// #3399: the Access card (named in #4075) holds what this bot has, one row each with its
// control (no second MCP servers card), an empty row with "+ Add" when it has
// nothing, an Add menu whose items say what they do and that the keyboard
// walks, and the bot's vault logins (moved from Shared with, owner decision 2026-11-10).
describe("bot profile page: Access card (#3399, #4075)", () => {
  const folded = async () => (await home("general")).querySelector<HTMLElement>('[data-settings-group="bot-profile-accounts"]')!;
  /** the card with every row drawn (a long list folds to three, #4075) */
  const accounts = async () => {
    const card = await folded();
    const more = card.querySelector<HTMLElement>('[data-bot-profile-accounts-fold="more"]');
    if (more) await click(more, "Show more");
    return card;
  };
  const rowLabels = (card: HTMLElement) => Array.from(card.querySelectorAll("[data-bot-profile-row] span.truncate.text-ink")).map((node) => node.textContent);
  const key = async (node: Element, which: string) => {
    await act(async () => { node.dispatchEvent(new KeyboardEvent("keydown", { key: which, bubbles: true, cancelable: true })); });
    await settle();
  };

  it("lists only what the bot has: an app or server still to connect stays in the Plugins window", async () => {
    await mount("en");
    const card = await accounts();
    const labels = rowLabels(card);
    expect(labels).toContain("Calendar");
    expect(labels).toContain("Mail");
    expect(labels, "the server still to connect").not.toContain("Github");
    expect(card.textContent).not.toContain(t("capabilities.state.toConnect"));
    expect(labels, "a skill is not an account").not.toContain("Notes");
  });

  it("one row per server with its switch in the row, and no second card or Manage in Plugins pill", async () => {
    await mount("en");
    const panel = (await home("general")).querySelector<HTMLElement>('[data-bot-profile-panel="general"]')!;
    const card = await accounts();
    expect(card.querySelector(`[role='switch'][aria-label="${t("botAccess.mcpAllow", { name: "Calendar" })}"]`), "the Calendar switch in its row").not.toBeNull();
    expect(panel.querySelectorAll(`[role='switch'][aria-label="${t("botAccess.mcpAllow", { name: "Calendar" })}"]`).length, "the server once on the tab").toBe(1);
    expect(panel.querySelector("[data-manage-in-connect-apps]")).toBeNull();
    expect(panel.textContent).not.toContain(t("connectors.tab.mcp") + t("botAccess.mcpDescription"));
    // every two-line row is the same height
    for (const row of Array.from(card.querySelectorAll<HTMLElement>("[data-bot-profile-row] > div:first-child"))) expect(row.className, row.textContent ?? "").toContain("min-h-[56px]");
  });

  it("with nothing, one empty row carries the Add pill", async () => {
    capabilitiesAnswer = { botId: "b1", engine: { kind: "claude", label: "Claude" }, items: [] };
    serversAnswer = { servers: [] };
    vaultAnswer = { items: [] };
    await mount("en");
    const card = await accounts();
    const empty = card.querySelector<HTMLElement>("[data-bot-profile-accounts-empty]");
    expect(empty, "the empty row").not.toBeNull();
    expect(empty!.querySelector(".truncate"), "the empty explanation stays readable beside Add").toBeNull();
    expect(empty!.textContent).toContain(t("botProfile.accounts.emptyTitle"));
    expect(empty!.textContent).toContain(t("botProfile.accounts.emptyLine"));
    expect(empty!.querySelector("[data-bot-profile-add]"), "Add in the row").not.toBeNull();
    expect(card.querySelectorAll("[data-bot-profile-add]").length, "one Add").toBe(1);
    expect(card.querySelector('[data-bot-profile-row="engine"]'), "no engine row").toBeNull();
  });

  it("the Add menu: a plus, described items, focus on the first, arrows move, Escape closes the menu only", async () => {
    await mount("en");
    const add = (await accounts()).querySelector<HTMLElement>("[data-bot-profile-add]")!;
    expect(add.querySelector("svg.lucide-plus"), "a plus before the word").not.toBeNull();
    expect(add.querySelector("svg.lucide-chevron-down"), "no chevron").toBeNull();
    await click(add, "Add");
    const menu = document.querySelector<HTMLElement>("[role='menu']")!;
    const items = Array.from(menu.querySelectorAll<HTMLElement>("[role='menuitem']"));
    expect(items.map((item) => item.getAttribute("data-bot-profile-add-item"))).toEqual(["apps", "mcp", "vault"]);
    for (const item of items) expect(item.querySelector("[data-bot-profile-add-description]")?.textContent?.trim(), item.textContent ?? "").toBeTruthy();
    expect(menu.textContent).toContain(t("botProfile.add.appsDescription"));
    expect(menu.textContent).toContain(t("botProfile.add.mcpDescription"));
    expect(document.activeElement, "focus on the first item").toBe(items[0]);
    await key(items[0]!, "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    await key(items[1]!, "End");
    expect(document.activeElement).toBe(items[2]);
    await key(items[2]!, "ArrowDown");
    expect(document.activeElement, "wraps to the first").toBe(items[0]);
    await key(items[0]!, "ArrowUp");
    expect(document.activeElement, "wraps to the last").toBe(items[2]);
    await key(items[2]!, "Home");
    expect(document.activeElement).toBe(items[0]);
    await key(items[0]!, "Escape");
    expect(document.querySelector("[role='menu']"), "the menu closed").toBeNull();
    expect(host.querySelector("[data-bot-profile-page]"), "the profile stays open").not.toBeNull();
    expect(document.activeElement, "focus back on Add").toBe(add);
    // ArrowDown on the pill opens the menu at its first item
    await key(add, "ArrowDown");
    expect(document.activeElement?.getAttribute("data-bot-profile-add-item")).toBe("apps");
  });

  it("the vault logins sit under Access, added from the Add menu, and leave Shared with", async () => {
    await mount("en");
    const card = await accounts();
    expect(rowLabels(card)).toContain("Supplier portal");
    expect(card.querySelector("[data-bot-profile-vault-remove]"), "Remove in its row").not.toBeNull();
    await click(card.querySelector<HTMLElement>("[data-bot-profile-add]"), "Add");
    await click(document.querySelector<HTMLElement>('[data-bot-profile-add-item="vault"]'), "Vault login");
    // #4470: the login form opens in a modal over the page
    const modal = document.querySelector<HTMLElement>('[data-bot-page-modal="vault-new"]');
    expect(modal, "the login form's modal").not.toBeNull();
    expect(modal!.querySelector('[data-bot-profile-row="vault-new"] [data-team-vault-form]'), "the login form in it").not.toBeNull();
    expect(card.querySelector("[data-team-vault-form]"), "nothing unfolds in the card").toBeNull();
    expect(modal!.textContent).toContain(t("botPanel.teamVault.help", { bot: fixture.bot.name }));
    expect(document.activeElement?.getAttribute("aria-label")).toBe(t("botPanel.teamVault.name"));
    expect(document.querySelector('[data-settings-card="bot.teamVault"]'), "no vault on Shared with").toBeNull();
  });

  // #4470: Connect apps opened from the bot page is its own window (the one
  // the sidebar opens, a window stays a window) over the page, which stays.
  it("regression #4470: Add > Apps opens Connect apps' own centred window over the bot page", async () => {
    await mount("en");
    const card = await accounts();
    await click(card.querySelector<HTMLElement>("[data-bot-profile-add]"), "Add");
    await click(document.querySelector<HTMLElement>('[data-bot-profile-add-item="apps"]'), "Apps");
    const store = latest as unknown as { pluginsOpen: boolean; personaEditor: unknown };
    expect(store.pluginsOpen).toBe(true);
    expect(store.personaEditor, "the bot page stays").not.toBeNull();
    // the window is a lazy screen: wait for its chunk
    await until(() => document.querySelector('[data-tour="apps-panel"]'));
    const window = document.querySelector<HTMLElement>('[data-tour="apps-panel"]')!;
    expect(window, "Connect apps' window").not.toBeNull();
    expect(window.getAttribute("role")).toBe("dialog");
    expect(window.getAttribute("aria-modal")).toBe("true");
    expect(window.hasAttribute("data-plugins-presentation"), "never a page of the bot page").toBe(false);
    expect(host.contains(window), "portalled over the page").toBe(false);
    expect(host.querySelector("[data-bot-profile-scroll]"), "the page is still under it").not.toBeNull();
  });

  it("a viewer the server would refuse sees each row's status with no switch, account choice or Use all", async () => {
    // an organization member without the tools permission (mcpServers and
    // mcpAccounts need bots.tools in shared/permissions.ts)
    viewerAnswer = { operator: false, principalId: "pr_alex", name: "Alex Example", role: "member", permissions: [] };
    // a server with two accounts would offer the account choice to a viewer who may set it
    serversAnswer = { servers: [
      { name: "mail", enabled: true, auth: "connected" },
      { name: "calendar", enabled: true, auth: "connected", accounts: [{ id: "default", auth: "connected" }, { id: "work", label: "Work", auth: "connected" }] },
    ] };
    await mount("en");
    const card = await accounts();
    const labels = rowLabels(card);
    expect(labels, "the rows stay").toContain("Calendar");
    expect(card.textContent, "each row says its state").toContain(t("capabilities.state.on"));
    expect(card.querySelector(`[role='switch'][aria-label="${t("botAccess.mcpAllow", { name: "Calendar" })}"]`), "no server switch").toBeNull();
    expect(card.querySelector("[data-mcp-account]"), "no account choice").toBeNull();
    expect(card.textContent, "no Use all").not.toContain(t("botAccess.mcpUseAll"));
  });

  // #4075: the owner, "That is not bot accounts. Find another term. Also
  // show only 3 lines and add a show more."
  const app = (name: string) => ({ key: `connector:account:${name.toLowerCase()}`, form: "connector", name, source: { kind: "account", label: "Example account" }, scope: "bot", state: "on", enabled: true, canToggle: true, engine: { mcp: "ok" } });
  const MANY = ["Billing", "Calendar", "Chat", "Contacts", "Docs", "Drive", "Forms", "Inventory", "Mail", "Notes", "Sheets", "Tasks", "Tickets", "Wiki", "Zoom"];
  const rowIds = (card: HTMLElement) => Array.from(card.querySelectorAll("[data-bot-profile-row]")).map((node) => node.getAttribute("data-bot-profile-row"));

  it("#4075: the group is named Access, and fifteen rows fold to three rows, then Show 12 more that unfolds in place and folds back", async () => {
    capabilitiesAnswer = { botId: "b1", engine: { kind: "claude", label: "Claude" }, items: MANY.map(app) };
    serversAnswer = { servers: [] };
    vaultAnswer = { items: [] };
    await mount("en");
    const card = await folded();
    expect(card.querySelector("h3")?.textContent).toBe("Access");
    expect(card.textContent).not.toContain("Bot accounts");
    expect(rowIds(card), "three rows").toEqual(["account-0", "account-1", "account-2"]);
    const more = card.querySelector<HTMLElement>("[data-bot-profile-accounts-fold]")!;
    expect(more, "one Show more line").not.toBeNull();
    expect(more.textContent).toBe("Show 12 more");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await click(more, "Show 12 more");
    expect(rowIds(card).length, "every row once unfolded").toBe(15);
    for (const name of MANY) expect(card.textContent).toContain(name);
    expect(card.querySelector('[data-bot-profile-action="engine"]'), "no engine Manage").toBeNull();
    const less = card.querySelector<HTMLElement>("[data-bot-profile-accounts-fold]")!;
    expect(less.textContent).toBe("Show less");
    expect(less.getAttribute("aria-expanded")).toBe("true");
    await click(less, "Show less");
    expect(rowIds(card).length, "folded back").toBe(3);
  });

  it("#4075: one row shows no fold control, and French names the group Accès", async () => {
    capabilitiesAnswer = { botId: "b1", engine: { kind: "claude", label: "Claude" }, items: [app("Calendar")] };
    serversAnswer = { servers: [] };
    vaultAnswer = { items: [] };
    await mount("fr");
    const card = await folded();
    expect(card.querySelector("h3")?.textContent).toBe("Accès");
    expect(rowIds(card)).toEqual(["account-0"]);
    expect(card.querySelector("[data-bot-profile-accounts-fold]"), "no control for one row").toBeNull();
  });

  it("#4075: French counts the hidden rows (Afficher 2 autres)", async () => {
    capabilitiesAnswer = { botId: "b1", engine: { kind: "claude", label: "Claude" }, items: MANY.slice(0, 5).map(app) };
    serversAnswer = { servers: [] };
    vaultAnswer = { items: [] };
    await mount("fr");
    const card = await folded();
    expect(card.querySelector("[data-bot-profile-accounts-fold]")?.textContent).toBe("Afficher 2 autres");
  });

  it("French: the menu items and the empty row say what they do", async () => {
    capabilitiesAnswer = { botId: "b1", engine: { kind: "claude", label: "Claude" }, items: [] };
    serversAnswer = { servers: [] };
    vaultAnswer = { items: [] };
    await mount("fr");
    const card = await accounts();
    expect(card.textContent).toContain("Ce bot n'a encore aucun accès");
    await click(card.querySelector<HTMLElement>("[data-bot-profile-add]"), "Ajouter");
    const menu = document.querySelector<HTMLElement>("[role='menu']")!;
    expect(menu.textContent).toContain("Connecte une application au nom de ce bot");
    expect(menu.textContent).toContain("Connexion du coffre");
  });

  // M-20261119-081 (before it #3400): Knowledge is To review then the Bot
  // folder in place; the Skills, Write a command and Its work sections are
  // gone, and the folder's "..." opens the Skills card in a modal.
  it("regression M-20261119-081: Knowledge shows To review, then the Bot folder in place; no Skills card, no Write a command, no Its work", async () => {
    await mount("en");
    skillsAnswer = {
      skills: [{ name: "weekly-report", description: "Writes the weekly status report.", enabled: true, source: "taught", warnings: [] }],
      staged: [{ id: "st1", name: "pricing-check", gist: "Compares a quote with the last three prices.", action: "create", sha256: "a".repeat(64), card: { threadId: "th1", requestId: "rq1", messageId: "m1" } }],
      library: [], assignedSkills: [],
    };
    let panel = await home("knowledge");
    const review = panel.querySelector<HTMLElement>('[data-settings-group="bot-profile-review"]')!;
    expect(review, "To review card").not.toBeNull();
    const folder = panel.querySelector<HTMLElement>("[data-files-folder]")!;
    expect(folder, "the Bot folder in place").not.toBeNull();
    expect(review.compareDocumentPosition(folder) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the Bot folder's grey label sits where To review's does, 12px in (#4420), not 4px
    const labelRow = (section: HTMLElement) => section.querySelector("h3")!.parentElement!;
    expect(labelRow(review).classList.contains("px-3"), "To review's label row").toBe(true);
    expect(labelRow(folder).classList.contains("px-3"), "the Bot folder's label row").toBe(true);
    expect(panel.querySelector("[data-skills-section]"), "no Skills card").toBeNull();
    expect(panel.querySelector("[data-write-command]"), "no Write a command card").toBeNull();
    expect(panel.querySelector('[data-settings-group="bot-profile-group-work"]'), "no Its work").toBeNull();
    expect(panel.querySelector('[data-bot-profile-subpage-open="routines"]'), "no Routines row").toBeNull();
    expect(review.querySelectorAll('[data-bot-profile-row^="review-st"]')).toHaveLength(1);
    expect(review.textContent).toContain("pricing-check");

    // the folder's "..." > Skills: the Skills card in a modal over the page, Escape returns to the menu's button
    await click(folder.querySelector<HTMLElement>("[data-files-options]"), "the folder's menu");
    await click(document.querySelector<HTMLElement>('[data-files-menu-item="skills"]'), "Skills");
    const modal = document.querySelector<HTMLElement>('[data-bot-page-modal="skills"]')!;
    expect(modal, "the Skills modal").not.toBeNull();
    expect(modal.querySelector("[data-skills-section]"), "the Skills card in it").not.toBeNull();
    expect(modal.querySelector('[data-skill-row="weekly-report"]')).not.toBeNull();
    expect(modal.querySelector("[data-write-command]"), "Write a command in it").not.toBeNull();
    await act(async () => { modal.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });
    expect(document.querySelector('[data-bot-page-modal="skills"]'), "closed").toBeNull();
    expect(host.querySelector("[data-bot-profile-page]"), "the page stays").not.toBeNull();
    expect(document.activeElement?.hasAttribute("data-files-options"), "focus back on the folder's menu").toBe(true);

    // > Write a command: the same modal, its field focused
    await click(host.querySelector<HTMLElement>("[data-files-folder] [data-files-options]"), "the folder's menu");
    await click(document.querySelector<HTMLElement>('[data-files-menu-item="command"]'), "Write a command");
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });
    const command = document.querySelector<HTMLElement>('[data-bot-page-modal="skills"] [data-write-command] input');
    expect(command, "the command field").not.toBeNull();
    expect(document.activeElement).toBe(command);
    await click(document.querySelector<HTMLElement>('[data-bot-page-modal="skills"] > [data-dialog-close]'), "close");

    skillsAnswer = { skills: [], staged: [], library: [], assignedSkills: [] };
    await home("general");
    panel = await home("knowledge");
    // nothing waits: the To review card is not drawn (M-20261125-066)
    expect(panel.querySelector('[data-settings-group="bot-profile-review"]')).toBeNull();
    expect(panel.textContent).not.toContain("You're all caught up");
  });
});

// #3401: the tab is named Analytics and opens on the block of the reference
// app (range, Messages and Hours saved, Top users, then Usage and
// Proactivity); the cost breakdown comes after it.
describe("bot profile page: Analytics tab (#3401)", () => {
  it("names the tab Analytics, Analytique in French", async () => {
    await mount("en");
    await home("general");
    expect(host.querySelector(`[data-bot-profile-tab="stats"]`)?.textContent).toBe("Analytics");
    act(() => root.unmount());
    host.remove();
    await mount("fr");
    await home("general");
    expect(host.querySelector(`[data-bot-profile-tab="stats"]`)?.textContent).toBe("Analytique");
  });

  // #4470 (the owner 2026-11-16, correcting #4420): every option of the bot
  // page that opens another surface opens it over the page, never as a page
  // in its place. All bots opens the Settings window at Usage, its own
  // window (a window stays a window), and the bot page stays under it.
  it("regression #4470: All bots opens the Settings window at Usage over the bot page, which stays", async () => {
    await mount("en");
    const node = await home("stats");
    await click(node.querySelector<HTMLElement>("[data-bot-analytics-all-bots]"), "All bots");
    const store = latest as unknown as { appSettingsOpen: boolean; appSettingsSection: string; personaEditor: unknown };
    expect(store.appSettingsOpen, "the Settings window").toBe(true);
    expect(store.appSettingsSection).toBe("usage");
    expect(store.personaEditor, "the bot page stays under it").not.toBeNull();
    const page = host.querySelector<HTMLElement>("[data-persona-modal]")!;
    expect(page.querySelector('[data-bot-profile-subpage="usage"]'), "no usage page in the column").toBeNull();
    expect(page.getAttribute("data-bot-profile-tab-current")).toBe("stats");
    // closing the window lands back on the bot page
    await act(async () => { dispatch({ type: "toggleAppSettings", open: false } as never); });
    await settle();
    expect((latest as unknown as { personaEditor: unknown }).personaEditor).not.toBeNull();
  });

  it("regression #4470, M-20261119-081: the Bot folder's menu > Open the Memory page opens it in a modal over the page; Escape closes it", async () => {
    await mount("en");
    const node = await home("knowledge");
    await click(node.querySelector<HTMLElement>("[data-files-folder] [data-files-options]"), "the folder's menu");
    await click(document.querySelector<HTMLElement>('[data-files-menu-item="memory"]'), "Open the Memory page");
    const store = latest as unknown as { activeView: string; memoryManagerOpen: boolean; personaEditor: unknown };
    expect(store.personaEditor, "the bot page stays").not.toBeNull();
    expect(store.activeView, "the main column stays the bot page").not.toBe("memory");
    expect(store.memoryManagerOpen).toBeFalsy();
    expect(openModals().map((modal) => modal.getAttribute("data-bot-page-modal"))).toEqual(["memory"]);
    const memoryModal = document.querySelector<HTMLElement>('[data-bot-page-modal="memory"]')!;
    expect(memoryModal.getAttribute("aria-label")).toBe(t("memoryManager.title"));
    // the Memory page is a lazy screen: wait for its chunk
    await until(() => memoryModal.querySelector("[data-memory-manager-presentation]"));
    const memory = memoryModal.querySelector<HTMLElement>('[data-memory-manager-presentation="modal"]');
    expect(memory, "the Memory page in the modal").not.toBeNull();
    // one close: Memory's own X (it closes the modal), no second one over its header
    expect(memoryModal.querySelector(":scope > [data-dialog-close]")).toBeNull();
    const memoryClose = memory!.querySelector<HTMLElement>(`[aria-label="${t("memoryManager.close")}"]`);
    expect(memoryClose).not.toBeNull();
    await act(async () => { memoryModal.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(openModals(), "closed").toEqual([]);
    expect(host.querySelector("[data-bot-profile-page]"), "the page stays").not.toBeNull();
    // and Memory's own X closes its modal the same way
    await click(host.querySelector<HTMLElement>("[data-files-folder] [data-files-options]"), "the folder's menu");
    await click(document.querySelector<HTMLElement>('[data-files-menu-item="memory"]'), "Open the Memory page");
    await until(() => document.querySelector(`[data-bot-page-modal="memory"] [aria-label="${t("memoryManager.close")}"]`));
    await click(document.querySelector<HTMLElement>(`[data-bot-page-modal="memory"] [aria-label="${t("memoryManager.close")}"]`), "Memory's X");
    expect(openModals()).toEqual([]);
  });

  it("draws the analytics block before the cost breakdown", async () => {
    await mount("en");
    const panel = (await home("stats")).querySelector<HTMLElement>('[data-bot-profile-panel="stats"]')!;
    const analytics = panel.querySelector("[data-bot-analytics]");
    const breakdown = panel.querySelector("[data-bot-usage-breakdown]");
    expect(analytics, "the analytics block").not.toBeNull();
    expect(breakdown, "the cost breakdown").not.toBeNull();
    expect(analytics!.compareDocumentPosition(breakdown!) & Node.DOCUMENT_POSITION_FOLLOWING, "the breakdown follows the analytics block").toBeTruthy();
  });
});

/** The type scale of docs/design/ux-reference-grokbot-cursor.md (11, 12, 13,
 * 14, 16, 20, 28) and sentence case for every label (#3402): no size off the
 * scale and no capitals by class, in what any view of the page draws and in
 * the sources of the page (an error line, a rule set that is off or a new
 * mascot draws only in some states). */
const OFF_SCALE = /(?:^|\s)(?:[a-z-]+:)*(?:text-\[(?:9|10|10\.5|11\.5|12\.5|13\.5|15)px\]|uppercase)(?=\s|$)/;
const PAGE_SOURCES = [
  "src/components/bot-profile/BotProfilePage.tsx",
  "src/components/bot-profile/BotProfilePage.tsx-parts/BotProfileHeader.tsx",
  "src/components/bot-profile/BotProfilePage.tsx-parts/BotProfileTabs.tsx",
  "src/components/bot-profile/BotProfilePage.tsx-parts/cards.tsx",
  "src/components/bot-profile/BotProfilePage.tsx-parts/subpages.tsx",
  "src/components/bot-settings/PaneSection.tsx",
  "src/components/floating-bots/MascotPicker.tsx",
  "src/components/floating-bots/MascotPickerPopover.tsx",
  "src/components/floating-bots/MascotHero.tsx",
  "src/components/floating-bots/MascotLookPreview.tsx",
  "src/components/bot-settings/RulesSection.tsx",
  "src/components/bot-settings/RulesSection.tsx-parts/SetRowParts.tsx",
  "src/components/bot-settings/RulesSection.tsx-parts/RuleSetEditor.tsx",
  "src/components/SuggestionFeedback.tsx",
  "src/components/bot-settings/HistorySection.tsx",
  "src/components/bot-settings/WriteCommandCard.tsx",
  "src/components/bot-settings/OwnerPermissionsCard.tsx",
  "src/components/bot-settings/CustomRulesCard.tsx",
];

describe("bot profile page: type scale, marks and words (#3402)", () => {
  it("no text size off the scale and no capitals in any view, header included", async () => {
    await mount("en");
    const hits = new Set<string>();
    for (const view of VIEWS) {
      const node = await column(view);
      for (const el of Array.from(node.querySelectorAll("*"))) {
        const cls = typeof el.getAttribute("class") === "string" ? el.getAttribute("class")! : "";
        if (OFF_SCALE.test(cls)) hits.add(`${viewName(view)} / ${describeNode(el)}`);
      }
    }
    expect(Array.from(hits)).toEqual([]);
  });

  it("no text size off the scale and no capitals in the sources of the page", async () => {
    const { readFileSync } = await import("node:fs");
    const hits: string[] = [];
    for (const file of PAGE_SOURCES) {
      readFileSync(file, "utf8").split("\n").forEach((line, index) => {
        for (const literal of line.match(/"[^"]*"/g) ?? []) if (OFF_SCALE.test(literal.slice(1, -1))) hits.push(`${file}:${index + 1}`);
      });
    }
    expect(hits).toEqual([]);
    // A chosen "Less of this" is text: the accent's text token, held to 4.5 to 1
    // on a card in every skin by check:contrast (the bare accent is a glyph colour).
    expect(readFileSync("src/components/SuggestionFeedback.tsx", "utf8")).not.toMatch(/"text-accent"/);
  });

  it("the audience line: a people mark when the bot is shared, the lock only when it is private", async () => {
    await mount("en");
    await home("general");
    const audience = () => host.querySelector<HTMLElement>("[data-bot-profile-audience]")!;
    expect(fixture.bot.grants?.length ?? 0).toBeGreaterThan(0);
    expect(audience().getAttribute("data-bot-profile-audience")).toBe("shared");
    expect(audience().querySelector(".lucide-users")).not.toBeNull();
    expect(audience().querySelector(".lucide-lock")).toBeNull();
    await act(async () => { dispatch({ type: "botPatched", bot: { ...fixture.bot, grants: [], directGrants: [], visibility: undefined } } as never); });
    await settle();
    expect(audience().getAttribute("data-bot-profile-audience")).toBe("private");
    expect(audience().querySelector(".lucide-lock")).not.toBeNull();
    expect(audience().querySelector(".lucide-users")).toBeNull();
  });

  it("says conversations, never threads; French says ce bot and Qui utilise quoi; the empty Versions page says what will show", () => {
    for (const locale of ["en", "fr"] as const) {
      setLocale(locale);
      for (const key of ["botProfile.v6.page.model.intro", "botPanel.turnLimits.threadsOpened"] as const) {
        expect(t(key), `${locale} ${key}`).not.toMatch(/thread|\bfils\b/i);
      }
      expect(t("botPanel.history.emptyVersions"), `${locale} versions empty`).toMatch(locale === "en" ? /restore/i : /restaurer/i);
    }
    setLocale("fr");
    expect(t("botProfile.v6.page.model.intro")).toMatch(/conversations/);
    expect(t("botPanel.turnLimits.threadsOpened")).toMatch(/conversations/i);
    for (const key of ["access.thisBot", "botPayer.ownerHelp", "botPayer.speakerHelp", "botPayer.privacy", "botPayer.groupHelp", "botPayer.asOnBot"] as const) {
      expect(t(key, { value: "x" }), `fr ${key}`).not.toMatch(/robot/i);
    }
    expect(t("botProfile.usage.intro")).toMatch(/^Qui utilise quoi/);
    setLocale("en");
  });
});

describe("the Outcomes tab (#4098, first lot: read from the routines that exist)", () => {
  const NOW = Date.now();
  const waitingRun = { id: "run-w", routineId: "r2", routineName: "Veille", botId: "scout", target: "bot", runOn: "maus", manual: false, status: "waiting", scheduledFor: NOW - 3_600_000, createdAt: NOW - 3_600_000, startedAt: NOW - 3_600_000, attention: "Which source should replace the one that closed?" };
  const doneRun = { id: "run-d", routineId: "r1", routineName: "Résumé", botId: "scout", target: "bot", runOn: "maus", manual: false, status: "completed", scheduledFor: NOW - 7_200_000, createdAt: NOW - 7_200_000, startedAt: NOW - 7_200_000, finishedAt: NOW - 7_000_000, output: "Twelve emails read. Two need a reply today." };

  /** The routines and runs of a test, in the store and in the server's listing alike (#5236). */
  async function hydrateRoutines(routines: unknown[], runs: unknown[]) {
    routinesAnswer = { routines, runs };
    await act(async () => { dispatch({ type: "routinesHydrated", routines, runs } as never); });
    await settle();
  }

  async function openOutcomes(runs: unknown[]) {
    await hydrateRoutines(fixture.routines, runs);
    return home("outcomes");
  }

  it("is the second tab; each routine is an outcome of its own; the dot shows while one needs the person", async () => {
    await mount("en");
    await home("general");
    const tabs = Array.from(host.querySelectorAll("[data-bot-profile-tab]")).map((node) => node.getAttribute("data-bot-profile-tab"));
    expect(tabs.slice(0, 2)).toEqual(["general", "outcomes"]);
    expect(host.querySelector('[data-bot-profile-tab="outcomes"]')!.textContent).toContain("Outcomes");
    expect(host.querySelector("[data-bot-profile-tab-dot]")).toBeNull();
    const node = await openOutcomes([waitingRun, doneRun]);
    expect(host.querySelector('[data-bot-profile-tab="outcomes"] [data-bot-profile-tab-dot]')).not.toBeNull();
    const panel = node.querySelector<HTMLElement>('[data-bot-profile-panel="outcomes"]')!;
    expect(panel.querySelector("[data-settings-group='bot-profile-outcomes'] h3")!.textContent).toBe("Outcomes");
    const rows = Array.from(panel.querySelectorAll<HTMLElement>("[data-outcome-row]"));
    // the one that needs the person first, then five in all before the fold
    expect(rows[0]!.getAttribute("data-outcome-row")).toBe("routine:r2");
    expect(rows[0]!.querySelector("[data-outcome-pill]")!.textContent).toBe("Needs you");
    expect(rows.length).toBe(5);
    expect(panel.querySelector("[data-outcomes-fold='more']")!.textContent).toBe("Show 1 more");
    const paused = rows.find((row) => row.getAttribute("data-outcome-row") === "routine:r3")!;
    expect(paused.querySelector("[data-outcome-pill]")).toBeNull();
    expect(paused.querySelector("[data-outcome-line]")!.textContent).toMatch(/Paused$/);
    expect(rows.find((row) => row.getAttribute("data-outcome-row") === "routine:r1")!.querySelector("[data-outcome-pill]")!.textContent).toBe("On track");
  });

  it("a row opens in place: the needs-you card with Reply in chat, then Results, Routines and Recent runs", async () => {
    await mount("en");
    const node = await openOutcomes([waitingRun, doneRun]);
    await click(node.querySelector<HTMLElement>('[data-outcome-row="routine:r1"] button[aria-expanded]'), "row r1");
    const open = node.querySelector<HTMLElement>('[data-outcome-row="routine:r1"] [data-outcome-open]')!;
    expect(open.querySelector("[data-outcome-reply]")).toBeNull();
    expect(open.querySelector("[data-outcome-results]")!.textContent).toContain("Two need a reply today.");
    expect(open.querySelector("[data-outcome-routines]")!.textContent).toContain("On");
    expect(open.querySelector('[data-outcome-run="run-d"]')!.getAttribute("data-outcome-run-word")).toBe("done");
    // a routine line opens the routine's page
    await click(open.querySelector<HTMLElement>('[data-outcome-routine="r1"]'), "routine line");
    expect(host.querySelector("[data-persona-modal]")!.getAttribute("data-bot-profile-subpage-current")).toBe("routines");

    const again = await openOutcomes([waitingRun, doneRun]);
    // #5236: the app reads the server's listing one second after it opens. The
    // card must still be there once that listing has landed, on every runner.
    await until(() => routinesListings > 0);
    expect(routinesListings).toBeGreaterThan(0);
    await settle();
    await click(again.querySelector<HTMLElement>('[data-outcome-row="routine:r2"] button[aria-expanded]'), "row r2");
    const cardSelector = '[data-outcome-row="routine:r2"] [data-outcome-open] [data-ask-card]';
    await expect.poll(async () => {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      return again.querySelector(cardSelector) !== null;
    }, { timeout: 15_000 }).toBe(true);
    const card = again.querySelector<HTMLElement>(cardSelector)!;
    expect(card.textContent).toContain("Which source should replace the one that closed?");
    expect(card.querySelector("[data-outcome-needs]")!.textContent).toBe("Needs you");
    // a waiting run can be cancelled beside Reply when its question was settled elsewhere
    expect(card.querySelector("[data-outcome-cancel-run]")!.textContent).toBe(t("routineRun.stop"));
    await click(card.querySelector<HTMLElement>("[data-outcome-cancel-run]"), "Stop");
    await until(() => cancelledRuns.includes("/api/routine-runs/run-w/cancel"));
    expect(cancelledRuns).toContain("/api/routine-runs/run-w/cancel");
    // nothing is answered here: Reply in chat leaves the page for the run in the chat
    await click(card.querySelector<HTMLElement>("[data-outcome-reply]"), "Reply in chat");
    expect(latest.personaEditor).toBeNull();
    expect(latest.routineRunWindow?.runId).toBe("run-w");
  });

  it("a reached outcome's line gives the day it was reached, never a relative time; a done run says the run card's word", async () => {
    const achievedAt = NOW - 3 * 86_400_000;
    for (const locale of ["en", "fr"] as const) {
      if (locale === "fr") {
        act(() => root.unmount());
        host.remove();
      }
      await mount(locale);
      const reached = { ...fixture.routines[0]!, id: "rg", enabled: false, goal: { text: "Publish the onboarding guide", status: "achieved", achievedAt } };
      await hydrateRoutines([reached], [{ ...doneRun, routineId: "rg" }]);
      const node = await home("outcomes");
      const row = node.querySelector<HTMLElement>('[data-outcome-row="routine:rg"]')!;
      const day = new Date(achievedAt).toLocaleDateString(locale, { month: "short", day: "numeric" });
      expect(row.querySelector("[data-outcome-line]")!.textContent).toContain(t("outcomes.reachedOn", { date: day }));
      expect(row.querySelector("[data-outcome-line]")!.textContent).not.toMatch(/ago|il y a|hier|yesterday/i);
      await click(row.querySelector<HTMLElement>("button[aria-expanded]"), "row rg");
      const run = node.querySelector<HTMLElement>('[data-outcome-row="routine:rg"] [data-outcome-run="run-d"]')!;
      expect(run.textContent).toContain(t("routineRun.card.done"));
    }
    setLocale("en");
  });

  it("New outcome at the label's right: the person writes the result; Enter sends it as their message in the bot's chat, asking for a routine, and the page moves to the chat", async () => {
    for (const locale of ["en", "fr"] as const) {
      if (locale === "fr") {
        act(() => root.unmount());
        host.remove();
        sentMessages.length = 0;
      }
      await mount(locale);
      const node = await openOutcomes([waitingRun, doneRun]);
      const group = node.querySelector<HTMLElement>("[data-settings-group='bot-profile-outcomes']")!;
      const add = group.querySelector<HTMLElement>("h3 ~ [data-outcomes-new]")!;
      expect(add.textContent).toBe(t("outcomes.new"));
      expect(group.querySelector("[data-outcomes-new-field]")).toBeNull();
      await click(add, "New outcome");
      const field = group.querySelector<HTMLInputElement>("[data-outcomes-new-field] input")!;
      expect(document.activeElement).toBe(field);
      expect(field.getAttribute("placeholder")).toBe(t("outcomes.newPlaceholder"));
      // an empty Enter sends nothing
      await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(sentMessages).toHaveLength(0);
      // Escape puts the field away
      await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(group.querySelector("[data-outcomes-new-field]")).toBeNull();
      await click(group.querySelector<HTMLElement>("[data-outcomes-new]"), "New outcome again");
      const again = group.querySelector<HTMLInputElement>("[data-outcomes-new-field] input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(again, "Every invoice sent within two days");
        again.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { again.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      await settle();
      expect(sentMessages).toHaveLength(1);
      expect(sentMessages[0]!.path).toBe(`/api/bots/${fixture.bot.id}/messages`);
      expect(sentMessages[0]!.body.text).toBe("Every invoice sent within two days");
      expect(sentMessages[0]!.body.dataContext).toEqual({ outcome: true });
      expect(latest.personaEditor).toBeNull();
    }
    setLocale("en");
  });

  it("no routine: the routines' own quiet line, its Ask it in chat, in English and French", async () => {
    for (const locale of ["en", "fr"] as const) {
      if (locale === "fr") {
        act(() => root.unmount());
        host.remove();
      }
      await mount(locale);
      await hydrateRoutines([], []);
      const node = await home("outcomes");
      const panel = node.querySelector<HTMLElement>('[data-bot-profile-panel="outcomes"]')!;
      expect(panel.querySelector("[data-outcome-row]")).toBeNull();
      expect(panel.querySelector("[data-routines-hint] [data-routines-ask]")!.textContent).toBe(t("botPanel.routines.hintAsk"));
      expect(panel.querySelector("h3")!.textContent).toBe(t("botProfile.tab.outcomes"));
    }
    setLocale("en");
  });
});

// Use the real Model fold so the test catches drift between row ids and bot fields.
it("changed filter follows the cache override in the bot Model fold", async () => {
  await mount("en", false);
  const bot = Object.assign(fixture.bot, { cacheKeepWarm: false });
  const answer = fixture.answer;
  fixture = { ...fixture, answer(path) {
    if (path === "/api/config") return json({ cacheKeepWarm: { enabled: true } });
    return answer(path);
  } };
  await act(async () => {
    dispatch({ type: "botPatched", bot } as never);
    dispatch({ type: "configStatus", config: { cacheKeepWarm: { enabled: true } } } as never);
  });
  await home("general");
  await click(host.querySelector("[data-bot-profile-search-toggle]"), "search");
  await click(host.querySelector("[data-settings-changed-only]"), "changed only");
  const modal = await column({ page: "model" });
  const row = modal.querySelector<HTMLElement>('[data-settings-row="botKeepWarm"]')!;
  expect(row).toBeTruthy();
  expect(row.hasAttribute("data-settings-search-match")).toBe(true);
  expect(row.closest("[data-settings-search-miss]")).toBeNull();
  await act(async () => dispatch({ type: "configStatus", config: {
    cacheKeepWarm: { enabled: true }, newBotDefaults: { profile: { cacheKeepWarm: false } },
  } } as never));
  expect(row.hasAttribute("data-settings-search-miss")).toBe(true);
});
