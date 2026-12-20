// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot, Group } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other", label: "Browser" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { AppSidebar } = await import("./AppSidebar");
const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
const { setSidebarDensity } = await import("@/lib/sidebar-preferences");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { chooseThreadsView } = await import("@/lib/thread-preferences");
const { projectsSwitch } = await import("@/lib/project-view");
const { setWebPanels } = await import("@/lib/web-panel-preferences");
setLocale("en");

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour, 0, 0).getTime();
const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [],
  tasks: [{ threadId: `t-${id}`, title: `${name} chat`, createdAt: at(17, 9) }],
  ...extra,
} as Bot);
const room = (id: string, name: string, extra: Partial<Group> = {}): Group => ({
  id, threadId: `t-${id}`, name, memberIds: [], defaultResponder: { kind: "everyone" },
  bulletin: "", unread: false, createdAt: 1, messages: [], ...extra,
} as Group);

let state: AppState;
let actions: Action[];
let root: Root;
let host: HTMLDivElement;
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function dispatch(action: Action) {
  actions.push(action);
  try { state = reducer(state, action); } catch { /* an action the test store does not hold */ }
}
async function draw(layout: "sagax" | "claude" = "claude") {
  await act(async () => { interfaceLayoutChoice.set(layout); });
  const sidebar = createElement(AppSidebar, { drawerOpen: false, onDrawerOpenChange: () => {}, composeOpen: false, onCompose: () => {} });
  await act(async () => { root.render(createElement(BotEditorStore, { value: { state, dispatch, ...commands } as never, children: sidebar })); });
}

const q = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T & HTMLElement>(selector);
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(17, 15));
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  try { localStorage.clear(); } catch { /* none */ }
  actions = [];
  state = {
    ...initialState, hydrated: true, selectedId: "atlas", activeView: "chat",
    bots: [
      bot("nova", "Nova", { title: "Chief of staff", pinned: true, chiefOfStaff: true }),
      bot("atlas", "Atlas", { title: "Service desk", pinned: true, tasks: [
        { threadId: "t-atlas", title: "This week's tickets", createdAt: at(17, 8), updatedAt: at(17, 10) },
        { threadId: "t-plan", title: "Server migration", createdAt: at(10), pinned: true },
        { threadId: "t-old", title: "Workstations", createdAt: at(15), updatedAt: at(15) },
      ] as Bot["tasks"] }),
      bot("rune", "Rune", { title: "Email" }),
    ],
    groups: [room("ops", "Ops room", { tasks: [{ threadId: "t-ops-1", title: "Rollout", createdAt: at(16), pinned: true }] as Group["tasks"] })],
    sections: [],
  } as AppState;
  setWebPanels([{ id: "p1", name: "Monthly report", page: { pageId: "demo-report-0001", botId: "atlas", threadId: "t-atlas" } }]);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  projectsSwitch.set("off");
  setWebPanels([]);
  setSidebarDensity("comfortable");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the Claude layout's left column", () => {
  it("keeps only collapse in the header and moves modes to Explore", async () => {
    await draw();
    expect(q("[data-sidebar-window-dots]")).toBeNull();
    expect(q("[data-places-mode]")).toBeNull();
    await act(async () => { q("button[aria-label='Explore']")!.click(); });
    await act(async () => { document.querySelector<HTMLElement>("[data-menu-key='code']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "showCode" });
    // Collapsing the wide column leaves only the opening control.
    await act(async () => { q<HTMLButtonElement>("[data-places-collapse]")!.click(); });
    await draw();
    expect(q("aside[data-sidebar]")).toBeNull();
    await act(async () => { q("[data-places-expand]")!.click(); });
    expect(q("[data-places-titlebar]")).not.toBeNull();
  });

  it("lists the places, then Pinned with an icon per row, then the latest conversations", async () => {
    await draw();
    expect(q("[data-places-list='places']")).not.toBeNull();
    const pinned = q("[data-places-pinned]")!;
    // the pinned bots, primary first, as the tight list's rows (mascot, name, role)
    expect([...pinned.querySelectorAll<HTMLElement>('[data-sidebar-bot-row][role="button"]')].map((row) => row.dataset.sidebarBotRow)).toEqual(["nova", "atlas"]);
    expect(pinned.textContent).toContain("Service desk");
    // the pinned page, opened like its chip in the chat bar
    expect(pinned.querySelector("[data-sidebar-place='page:p1']")!.textContent).toBe("Monthly report");
    // the pinned threads of every bot and room, newest first
    expect([...pinned.querySelectorAll<HTMLElement>("[data-sidebar-thread-row]")].map((row) => row.dataset.sidebarThreadRow)).toEqual(["t-ops-1", "t-plan"]);
    // the recents, without the pinned ones; the sagax list of bots is not drawn
    expect(all("[data-recent-threads] [data-sidebar-thread-row]").map((row) => row.dataset.sidebarThreadRow)).toEqual(["t-atlas", "t-nova", "t-rune"]);
    expect(q("[data-sidebar-tile-labels]")).toBeNull();
    expect(q("[data-sidebar-bot-row='rune']")).toBeNull();
  });

  it("opens a pinned room thread through its room, and folds Pinned under its heading", async () => {
    await draw();
    await act(async () => { q<HTMLButtonElement>("[data-places-pinned] [data-sidebar-thread-row='t-ops-1']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "switchGroupTask", groupId: "ops", threadId: "t-ops-1" });
    await act(async () => { q<HTMLButtonElement>("[data-places-pinned] button[aria-expanded]")!.click(); });
    expect(q("[data-places-pinned] [data-sidebar-thread-row]")).toBeNull();
  });

  // Lot D3a review (#8352): the recents are the column's only list of
  // conversations, so an unread room thread and a colleague's unread
  // conversation show there, each ending with its owner's face as a bot's
  // thread ends with its mascot, and each acted on by its own list's row
  // actions (a room's: open, rename, delete, pin; a colleague's: those and
  // pause, archive, move). A paused thread that asks nothing stays out.
  it("lists an unread room thread and a colleague's unread conversation in the recents, with their own row actions", async () => {
    state = { ...state, groups: [
      ...state.groups,
      room("lab", "Lab room", { unread: true, memberIds: ["atlas"], tasks: [{ threadId: "t-lab", title: "Lab rollout", createdAt: at(17, 8), updatedAt: at(17, 14) }] as Group["tasks"] }),
      room("sam", "Sam", { peopleDm: true, humanIds: ["local-owner", "sam"], tasks: [
        { threadId: "t-sam", title: "Badges", createdAt: at(17, 8), updatedAt: at(17, 13), unread: true },
        { threadId: "t-sam-2", title: "On hold", createdAt: at(17, 8), updatedAt: at(17, 12), snoozedUntil: 0 },
      ] as Group["tasks"] }),
    ] };
    await draw();
    await act(async () => { q("[data-recent-view-all]")!.click(); });
    const recents = all("[data-recent-threads] [data-sidebar-thread-row]");
    expect(recents.map((row) => row.dataset.sidebarThreadRow)).toEqual(["t-lab", "t-sam", "t-atlas", "t-nova", "t-rune", "t-old"]);
    expect(recents.slice(0, 2).map((row) => row.title)).toEqual([expect.stringContaining("Unread"), expect.stringContaining("Unread")]);
    expect(q("[data-recent-threads] [data-thread-owner='lab']")).not.toBeNull();
    expect(q("[data-recent-threads] [data-thread-owner='sam']")!.title).toBe("Sam");
    await act(async () => { recents[0]!.click(); });
    expect(actions.at(-1)).toEqual({ type: "select", id: "lab" });
    const menuItems = async (threadId: string) => {
      await act(async () => { q<HTMLButtonElement>(`[data-recent-threads] [data-sidebar-thread-row='${threadId}']`)!.parentElement!.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click(); });
      const items = [...document.querySelectorAll<HTMLElement>("[data-thread-menu] [data-thread-menu-item]")].map((item) => item.dataset.threadMenuItem);
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      return items;
    };
    expect(await menuItems("t-lab")).toEqual(expect.arrayContaining(["pin"]));
    expect(await menuItems("t-lab")).not.toContain("snooze");
    expect(await menuItems("t-sam")).toEqual(expect.arrayContaining(["pin", "snooze", "archive"]));
  });

  it("keeps a pinned bot's row on one line, its threads in the recents, whatever the threads view", async () => {
    await act(async () => { chooseThreadsView("sidebar"); });
    await draw();
    expect(q("[data-places-pinned] [data-sidebar-bot-row='atlas']")).not.toBeNull();
    expect(all("[data-places-pinned] [role='group'] [role='group']")).toHaveLength(0);
  });

  it("places search above the account without the inbox bell", async () => {
    await draw();
    const foot = q("[data-places-foot]")!;
    expect(foot.querySelector("[data-sidebar-inbox-bell]")).toBeNull();
    expect(q("[data-sidebar-place='search']")!.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q("[data-sidebar-connect-apps]")).toBeNull();
  });

  it("hides the whole column when collapsed", async () => {
    await act(async () => { setSidebarDensity("icons"); });
    await draw();
    expect(q("[data-places-rail]")).toBeNull();
    expect(q("[data-places-expand]")).not.toBeNull();
  });

  it("offers project creation and navigation only when enabled", async () => {
    projectsSwitch.set("off");
    await draw();
    expect(q("[data-sidebar-place='create']")).toBeNull();
    await act(async () => { projectsSwitch.set("on"); });
    await act(async () => { q("[data-sidebar-place='projects']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "showProjects" });
    await act(async () => { q("[data-sidebar-place='project']")!.click(); });
    expect(document.querySelector("[data-project-name-field]")).not.toBeNull();
  });

  it("starts a new conversation from New with the bot on screen, its home greeting the person (lot D3d)", async () => {
    await act(async () => { chooseThreadsView("header"); });
    await draw();
    await act(async () => { q<HTMLButtonElement>("[data-places-list] [data-sidebar-place='new']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "newTask", botId: "atlas" });
  });

  it("expands once, opens the library and reaches published pages", async () => {
    await draw();
    expect(q("[data-recent-view-all]")!.textContent).toBe("More conversations");
    await act(async () => { q("[data-recent-view-all]")!.click(); });
    expect(q("[data-sidebar-thread-row='t-old']")).not.toBeNull();
    expect(q("[data-recent-view-all]")!.textContent).toBe("Show all");
    await act(async () => { q("[data-recent-view-all]")!.click(); });
    expect(q("[data-recent-threads]")!.getAttribute("aria-label")).toBe("Library");
    await act(async () => { q("[data-sidebar-place='files']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "pickBotPanelTab", botId: "atlas", tab: "library" });
    await act(async () => { q("[data-sidebar-place='pages']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "showPublishedPages" });
  });

  it("filters rolling periods, including empty results and all time", async () => {
    vi.setSystemTime(at(20));
    await draw();
    const choose = async (key: string) => {
      await act(async () => { q("[data-recent-threads] button[aria-haspopup]")!.click(); });
      await act(async () => { document.querySelector<HTMLElement>(`[data-menu-key='${key}']`)!.click(); });
    };
    await choose("day");
    expect(q("[data-recent-threads]")!.textContent).toContain("No conversations in this period.");
    await choose("week");
    expect(all("[data-recent-threads] [data-sidebar-thread-row]")).toHaveLength(3);
    vi.setSystemTime(at(30));
    await choose("all");
    expect(q("[data-recent-threads]")!.getAttribute("aria-label")).toBe("All time");
  });

  it("leaves today's sidebar unchanged in the default layout", async () => {
    await draw("sagax");
    expect(q("[data-places-titlebar]")).toBeNull();
    expect(q("[data-places-list]")).toBeNull();
    expect(q("[data-recent-threads]")).toBeNull();
    expect(q("[data-sidebar-bot-row='rune']")).not.toBeNull();
    expect(q("[data-sidebar-connect-apps]")).not.toBeNull();
  });
});
