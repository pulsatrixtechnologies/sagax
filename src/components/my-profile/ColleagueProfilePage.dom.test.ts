// @vitest-environment happy-dom
// A person's right panel in the bot panel's style, its gear, and a colleague's read-only profile page
// (M-20261207-002, M-20261207-003, D-20261207-003): the panel draws the bot panel's parts and keeps every field it
// had; the gear opens the colleague's page, or your own My profile on your own panel; the page shows the four blocks
// (who they are, level and achievements, the files you share, their bots you see), none of My profile's own sections
// and no control that changes anything, and it asks the server only what the panel already asks.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACHIEVEMENTS } from "../../../shared/achievements-catalog";
import { levelFor } from "../../../shared/achievements";
import { resetAchievementsForTests, setAchievementsFetcher } from "@/lib/achievements";
import { setLocale } from "@/lib/i18n";
import { resetPersonLabelsForTests } from "@/lib/person-labels";
import { resetPublicAchievementsForTests } from "@/lib/public-achievements";
import { resetServerFeatures } from "@/lib/server-features";
import { ownProfileShown, profilePersonId } from "@/state/store/reduce-profile";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Group } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));
vi.mock("../DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("../DesktopCapabilities")>(),
  useCaptionChrome: () => ({ padClass: "", dragProps: {}, noDragStyle: undefined, controlsShiftStyle: undefined }),
  useMacInsetChrome: () => ({ macInset: false, browser: false }),
}));

const { MyProfileHost } = await import("./MyProfileHost");
const { PersonPanel } = await import("../PersonPanel");

const VIEWER = "pr_sam";
const ADA = "pr_ada";
const HOUR = 3_600_000;
const NOW = Date.now();

const directory = {
  people: [
    { principalId: ADA, name: "Ada Example", login: "ada", email: "ada@example.test", role: "member", disabled: false, teams: [{ id: "t1", manager: true }] },
    { principalId: VIEWER, name: "Sam Rivera", login: "sam", email: "sam@example.test", role: "member", disabled: false, teams: [] },
  ],
  teams: [{ id: "t1", name: "Support" }],
  viewer: { principalId: VIEWER, orgRole: "member", managedTeamIds: [] },
};
const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({ id, threadId: `t-${id}`, name, title: "", description: "", color: "green", modelSelection: { instanceId: "i", model: "m", auto: true }, messages: [], tasks: [], ...extra } as Bot);
const BOTS = [
  bot("nimbus", "Nimbus", { title: "Research", ownerUserId: ADA }),
  bot("pixel", "Pixel", { ownerUserId: ADA, color: "pink" }),
  bot("orion", "Orion", { ownerUserId: VIEWER }),
];
const GROUPS = [{ id: "g-design", threadId: "t-g", name: "Design review", humanIds: [VIEWER, ADA], memberIds: [], messages: [], unread: false } as unknown as Group];
const unlocked = ACHIEVEMENTS.filter((item) => !item.hidden).slice(0, 9).map((item, index) => ({ id: item.id, points: item.points, unlockedAt: NOW - (9 - index) * HOUR }));
const points = unlocked.reduce((sum, item) => sum + item.points, 0);
const FILE = { id: "f1", messageId: "m1", source: "attachment", path: "notes.md", name: "notes.md", mime: "text/markdown", at: NOW - HOUR, size: 10, available: true, threadId: "t-g", groupId: "g-design", groupName: "Design review" };

/** The reads the person panel already makes about a colleague (and My profile about yourself): nothing else. */
const PANEL_READS = [/^\/api\/org$/, /^\/api\/org\/directory$/, /^\/api\/org\/presence$/, /^\/api\/people\/labels$/, /^\/api\/achievements\/public$/, /^\/api\/people\/pr_ada\/library$/, /^\/api\/threads\/[\w-]+\/files\/[\w-]+\/thumb$/];

let asked: string[] = [];
let state: AppState;
let root: Root;
let container: HTMLDivElement;

function answer(path: string): unknown {
  if (path === "/api/org") return { org: { name: "Example", identity: { kind: "perspicax", issuer: "https://id.example.test" } }, link: { state: "ok" }, viewerRole: "member", settings: {} };
  if (path === "/api/org/directory") return directory;
  if (path === "/api/people/labels") return { labels: { [ADA]: "Design lead" } };
  if (path === `/api/people/${ADA}/library`) return { files: [FILE] };
  return null;
}

function Shell() {
  const page = state.activeView === "profile";
  return createElement("div", null,
    page ? createElement(MyProfileHost, { organization: true, onRoutinesBack: () => {}, onOpenRoom: () => {} }) : null,
    !page && state.personPanelId ? createElement(PersonPanel, { key: state.personPanelId, personId: state.personPanelId }) : null);
}

const settle = async () => { for (let turn = 0; turn < 8; turn += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const dispatch = (action: Action) => { state = reducer(state, action); draw(); };
const draw = () => root.render(createElement(BotEditorStore, {
  value: { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} } as never,
  children: createElement(Shell),
}));
async function mount(first: Action) {
  state = reducer({
    ...initialState, connected: true, hydrated: true, bots: BOTS, groups: GROUPS,
    config: { profile: { name: "Sam Rivera", email: "sam@example.test" }, viewer: { principalId: VIEWER, name: "Sam Rivera", role: "member" } } as unknown as AppState["config"],
  }, first);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { draw(); });
  await settle();
}
async function click(selector: string) {
  const target = container.querySelector<HTMLElement>(selector);
  if (!target) throw new Error(`nothing to click at ${selector}`);
  await act(async () => { target.click(); });
  await settle();
}

beforeEach(() => {
  setLocale("en");
  asked = [];
  resetServerFeatures();
  resetPersonLabelsForTests({ [ADA]: "Design lead" });
  resetPublicAchievementsForTests({ [ADA]: { points, level: levelFor(points).level, title: "rookie", unlocked } });
  resetAchievementsForTests({ status: "unavailable" });
  setAchievementsFetcher(async () => new Response("null", { status: 404 }));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(typeof input === "string" || input instanceof URL ? input : input.url), "http://localhost").pathname;
    asked.push(path);
    const body = answer(path);
    return new Response(JSON.stringify(body ?? { error: "no route" }), { status: body === null ? 404 : 200, headers: { "content-type": "application/json" } });
  }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("a person's panel in the bot panel's style (M-20261207-002)", () => {
  it("draws the colour band, the gear then Close, the photo, Name · Label and the round tabs, and keeps every field", async () => {
    await mount({ type: "openPersonPanel", personId: ADA });
    const panel = container.querySelector("[data-person-panel]")!;
    expect(panel.querySelector("[data-person-panel-banner-block] [data-banner-preset]")).not.toBeNull();
    expect([...panel.querySelectorAll("[data-bot-panel-buttons] button")].map((button) => button.getAttribute("aria-label"))).toEqual(["View profile", "Close"]);
    expect(panel.querySelector("[data-person-panel-photo] [data-presence-person]") ?? panel.querySelector("[data-person-panel-photo]")).not.toBeNull();
    expect(panel.querySelector("[data-bot-name-row]")?.textContent).toBe("Ada Example·Design lead");
    expect([...panel.querySelectorAll("[data-person-panel-tabs] [data-panel-tab]")].map((tab) => tab.getAttribute("data-panel-tab"))).toEqual(["profile", "library", "achievements"]);
    for (const text of ["ada@example.test", "ada", "Support (manager)", "Design review", "Nimbus", "Pixel", "Message"]) expect(panel.textContent).toContain(text);
  });

  it("opens the colleague's profile page from the gear, read-only, and your own My profile from yours", async () => {
    await mount({ type: "openPersonPanel", personId: ADA });
    await click("[data-person-panel-gear]");
    expect(state.activeView).toBe("profile");
    expect(profilePersonId(state, VIEWER)).toBe(ADA);
    expect(ownProfileShown(state)).toBe(false);
    expect(state.personPanelId).toBeNull();
    act(() => root.unmount());
    container.remove();

    await mount({ type: "openPersonPanel", personId: VIEWER });
    expect(container.querySelector("[data-person-panel-gear]")?.getAttribute("aria-label")).toBe("Open My profile");
    await click("[data-person-panel-gear]");
    expect(state.activeView).toBe("profile");
    expect(profilePersonId(state, VIEWER)).toBeNull();
    expect(ownProfileShown(state)).toBe(true);
  });
});

describe("a colleague's profile page (D-20261207-003)", () => {
  it("shows the four blocks and nothing of My profile's own, with no control that edits", async () => {
    await mount({ type: "showProfile", personId: ADA } as Action);
    const page = container.querySelector("[data-colleague-profile]")!;
    expect(page).not.toBeNull();
    expect(container.querySelector("[data-profile-frame]")?.getAttribute("aria-label")).toBe("Ada Example's profile");
    expect(container.querySelector("[data-my-profile-name]")?.textContent).toBe("Ada Example");
    expect(container.querySelector("[data-my-profile-line]")?.textContent).toBe(`Design lead · Level ${levelFor(points).level} · Title: Rookie`);
    expect(container.querySelector("[data-my-profile-level]")).not.toBeNull();
    expect([...page.querySelectorAll("[data-colleague-profile-section]")].map((node) => node.getAttribute("data-colleague-profile-section"))).toEqual(["identity", "achievements", "library", "bots"]);
    expect(page.querySelectorAll("[data-recent-achievement]")).toHaveLength(6);
    expect(page.querySelector('[data-colleague-profile-section="library"]')?.textContent).toContain("notes.md");
    expect([...page.querySelectorAll('[data-colleague-profile-section="bots"] [data-bot-profile-row]')].map((row) => row.getAttribute("data-bot-profile-row"))).toEqual(["nimbus", "pixel"]);
    // absent, not greyed: My profile's sections, its Edit and Settings, a label editor, a pin
    expect(container.querySelector("[data-my-profile-section]")).toBeNull();
    expect(container.querySelector("[data-my-profile-edit]")).toBeNull();
    expect(container.querySelector("[data-my-profile-settings]")).toBeNull();
    expect(container.querySelector("[data-inline-edit]")).toBeNull();
    expect(container.querySelector("input, textarea, select, [role=switch]")).toBeNull();
    expect([...container.querySelectorAll("[data-my-profile-banner-bar] button")].map((button) => button.getAttribute("aria-label"))).toEqual(["Close"]);
    expect(container.textContent).not.toMatch(/Memory|Routines|My computers|Webhooks|Usage/);
  });

  it("asks the server only what the person panel already asks", async () => {
    await mount({ type: "showProfile", personId: ADA } as Action);
    // the labels and the public cards are planted by their test seams; their reads are in PANEL_READS
    for (const read of ["/api/org/directory", `/api/people/${ADA}/library`]) expect(asked).toContain(read);
    expect(asked.filter((path) => !PANEL_READS.some((rule) => rule.test(path)))).toEqual([]);
  });

  it("opens a bot's conversation from its row and folds the achievements to two rows", async () => {
    await mount({ type: "showProfile", personId: ADA } as Action);
    await click('[data-colleague-achievements-fold="more"]');
    expect(container.querySelectorAll("[data-recent-achievement]")).toHaveLength(9);
    await click('[data-colleague-profile-section="bots"] [data-bot-profile-row="nimbus"] [data-card-row-open]');
    expect(state.activeView).toBe("chat");
    expect(state.selectedId).toBe("nimbus");
  });

  it("says a private card is private and draws no level", async () => {
    resetPublicAchievementsForTests({});
    await mount({ type: "showProfile", personId: ADA } as Action);
    expect(container.querySelector("[data-my-profile-level]")).toBeNull();
    expect(container.querySelector("[data-my-profile-stats]")).toBeNull();
    expect(container.querySelector('[data-colleague-profile-section="achievements"]')?.textContent).toContain("This person keeps their achievements private.");
  });

  it("never shows an id: someone the directory does not list reads as a person, with the directory's note", async () => {
    const ghost = "pr_0c9f6f8e-1b2a-4c3d-9e8f-123456789abc";
    await mount({ type: "showProfile", personId: ghost } as Action);
    expect(container.textContent).not.toContain("0c9f6f8e");
    expect(container.querySelector('[data-colleague-profile-section="identity"]')?.textContent).toContain("not in your organization");
  });

  it("shows your own My profile, unchanged, when the page names you", async () => {
    await mount({ type: "showProfile", personId: VIEWER } as Action);
    expect(container.querySelector("[data-colleague-profile]")).toBeNull();
    expect(container.querySelector("[data-profile-frame]")?.getAttribute("aria-label")).toBe("My profile");
  });
});
