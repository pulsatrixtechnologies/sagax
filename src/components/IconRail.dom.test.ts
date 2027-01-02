// @vitest-environment happy-dom
// Interface presets, lot D5a (M-20261217-036, #8343): the Dots layout's left
// column, the real AppSidebar on a store. The icon rail draws the places the
// registry gives the rail layout (src/lib/places.ts), each once, with the
// sidebar's own foot pieces; the list beside it is the sidebar's own list,
// with the selected bot's work grouped by place under its head (New, Search)
// and the roster folded under it.
// The default layout and a phone-width window draw what they drew.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopBridgeStatus } from "@/lib/desktop-bridge";
import type { Action, AppState, Bot } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const viewport = vi.hoisted(() => ({ width: 1338, lists: new Set<Set<() => void>>() }));
function matchMedia(query: string) {
  const min = /min-width:\s*(\d+)px/.exec(query);
  const listeners = new Set<() => void>();
  viewport.lists.add(listeners);
  const add = (listener: () => void) => listeners.add(listener);
  const remove = (listener: () => void) => listeners.delete(listener);
  return { get matches() { return min ? viewport.width >= Number(min[1]) : false; }, media: query, onchange: null, dispatchEvent: () => true,
    addEventListener: (_: string, listener: () => void) => add(listener), removeEventListener: (_: string, listener: () => void) => remove(listener), addListener: add, removeListener: remove };
}

const { AppSidebar } = await import("./AppSidebar");
const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const prefs = await import("@/lib/sidebar-preferences");
const { setLocale } = await import("@/lib/i18n");
const { setShowThreads } = await import("@/lib/thread-preferences");
setLocale("en");

const bot = (id: string, name: string, extra: Partial<Bot>): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false, section: "Ops",
  modelSelection: { instanceId: "test", model: "m" }, messages: [{ id: `m-${id}`, role: "bot", kind: "text", text: "Synthetic reply.", at: 1 }], ...extra,
} as Bot);

let state: AppState, dispatched: Action[], root: Root, host: HTMLDivElement;
const compose = vi.fn();

const { UiCustomizeProvider, useUiCustomize } = await import("./ui-customize");
const { projectsSwitch } = await import("@/lib/project-view");
let customize: ReturnType<typeof useUiCustomize>;
function Probe() {
  customize = useUiCustomize();
  return null;
}
async function draw() {
  const dispatch = (action: Action) => { dispatched.push(action); try { state = reducer(state, action); } catch { /* not held here */ } };
  const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: createElement(UiCustomizeProvider, null, createElement(AppSidebar, { drawerOpen: false, onDrawerOpenChange: () => {}, composeOpen: false, onCompose: compose }), createElement(Probe)) })); });
}
async function resize(width: number) {
  viewport.width = width;
  await act(async () => { for (const listeners of viewport.lists) for (const listener of listeners) listener(); });
}

const rail = () => host.querySelector<HTMLElement>("[data-icon-rail]");
const list = () => host.querySelector<HTMLElement>("aside[data-sidebar]");
const places = (scope: Element | null) => [...(scope?.querySelectorAll<HTMLElement>("[data-sidebar-place]") ?? [])].map((row) => row.dataset.sidebarPlace);
const toggle = () => host.querySelector<HTMLButtonElement>("[data-icon-rail-toggle]")!;

const fold = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("[data-dots-folds] [data-sidebar-section-header]")].find((button) => button.textContent?.includes(name))!;
beforeAll(() => { vi.stubGlobal("matchMedia", matchMedia); });
afterAll(() => { vi.unstubAllGlobals(); });
beforeEach(() => {
  localStorage.clear();
  viewport.width = 1338;
  dispatched = [];
  compose.mockReset();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  state = {
    ...initialState, connected: true, hydrated: true, selectedId: "atlas", activeView: "chat",
    config: { profile: { name: "Sample Person" } } as AppState["config"],
    bots: [
      bot("atlas", "Atlas", { tasks: [
        { threadId: "t-atlas", title: "This week's tickets", createdAt: 3, updatedAt: 30 },
        { threadId: "t-atlas-2", title: "Server move", createdAt: 2, updatedAt: 20, pinned: true },
      ] as Bot["tasks"] }),
      bot("iris", "Iris", { unread: true, tasks: [{ threadId: "t-iris", title: "Nightly backups", createdAt: 1, updatedAt: 10, unread: true }] as Bot["tasks"] }),
    ],
    sections: ["Ops"],
  } as AppState;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  projectsSwitch.set("off");
  interfaceLayoutChoice.set("sagax");
  prefs.setSidebarDensity("comfortable");
  setShowThreads(false);
});

describe("the Dots layout's left column", () => {
  it("the rail draws Home and the registry's places the list does not head, each once, then the Inbox, More and Connect apps", async () => {
    interfaceLayoutChoice.set("dots");
    await draw();
    expect(places(rail())).toEqual(["home", "pages", "routines"]);
    expect(rail()!.querySelector("[data-sidebar-inbox-bell]")).not.toBeNull();
    expect(rail()!.querySelector("[data-sidebar-connect-apps]")).not.toBeNull();
    expect(rail()!.querySelector('button[aria-haspopup="menu"][aria-label="Sample Person"]')).not.toBeNull();
    // New and Search head the list, never the rail
    expect(places(host.querySelector("[data-dots-list-head]"))).toEqual(["new"]);
    expect(host.querySelector("[data-dots-list-head] [data-dots-list-search]")).not.toBeNull();
    await act(async () => { host.querySelector<HTMLElement>("[data-icon-rail-more]")!.closest("button")!.click(); });
    expect([...document.querySelectorAll<HTMLElement>('[role="menu"] [data-menu-key]')].map((item) => item.dataset.menuKey)).toEqual(["team-map", "memory", "achievements"]);
  });

  it("each place opens its own action", async () => {
    interfaceLayoutChoice.set("dots");
    await draw();
    await act(async () => { rail()!.querySelector<HTMLElement>('[data-sidebar-place="routines"]')!.click(); });
    await act(async () => { rail()!.querySelector<HTMLElement>("[data-sidebar-connect-apps]")!.click(); });
    await act(async () => { host.querySelector<HTMLElement>('[data-dots-list-head] [data-sidebar-place="new"]')!.click(); });
    expect(dispatched).toEqual([{ type: "showRoutines" }, { type: "togglePlugins", open: true }]);
    expect(compose).toHaveBeenCalledTimes(1);
  });

  it("without a selected bot the list is the sidebar's own, one line per bot, its account row in the rail, and two groups folded until opened", async () => {
    interfaceLayoutChoice.set("dots");
    state = { ...state, selectedId: "" };
    await draw();
    expect(list()!.dataset.sidebarDensity).toBe("tight");
    expect(list()!.querySelector('[data-sidebar-bot-row="iris"][role="button"]')).not.toBeNull();
    expect(list()!.querySelector("[data-sidebar-account-row]")).toBeNull();
    expect(fold("Pinned threads").getAttribute("aria-expanded")).toBe("false");
    expect(fold("Recents").getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector("[data-recent-threads]")).toBeNull();
    await act(async () => { fold("Recents").click(); });
    expect([...host.querySelectorAll<HTMLElement>("[data-recent-threads] [data-sidebar-thread-row]")].map((row) => row.textContent)).toEqual([expect.stringContaining("This week's tickets"), expect.stringContaining("Nightly backups")]);
    await act(async () => { fold("Pinned threads").click(); });
    expect(host.querySelector("[data-dots-pinned-threads]")!.textContent).toContain("Server move");
  });

  it.each(["sagax", "claude", "grok"] as const)("keeps the %s sidebar free of Dots work", async layout => {
    interfaceLayoutChoice.set(layout);
    await draw();
    expect(host.querySelector("[data-dots-work], [data-dots-folds], [data-icon-rail]")).toBeNull();
    const sidebar = list()!;
    const rows = (attribute: string) => [...sidebar.querySelectorAll(`[${attribute}]`)].map(row => row.getAttribute(attribute));
    if (layout === "claude") {
      expect(places(sidebar)).toEqual(["new", "search", "library", "routines", "capabilities"]);
      expect(rows("data-sidebar-thread-row")).toEqual(["t-atlas-2", "t-atlas", "t-iris"]);
    } else {
      expect(rows("data-sidebar-section-id")).toEqual(["section:Ops"]);
      expect(rows("data-sidebar-bot-row")).toEqual(["atlas", "iris"]);
    }
  });

  it("keeps pinned bots, Projects and both folds when a bot is selected", async () => {
    interfaceLayoutChoice.set("dots");
    projectsSwitch.set("on");
    state.bots[1].pinned = true;
    state.bots[0].tasks![0].surface = "local";
    state.bots[0].tasks![1].surface = "cloud";
    await draw();
    await act(async () => { fold("Pinned threads")?.click(); fold("Recents")?.click(); });
    for (const width of [1280, 900, 640, 1200]) {
      await resize(width);
      if (width === 640) {
        expect(rail()).not.toBeNull();
        expect(list()).toBeNull();
        continue;
      }
      expect(list()!.querySelector("[data-sidebar-projects]")).not.toBeNull();
      expect(list()!.querySelector('[data-sidebar-pinned-rows] [data-sidebar-bot-row="iris"]')).not.toBeNull();
      expect(list()!.querySelectorAll("[data-dots-work]")).toHaveLength(2);
      expect(fold("Pinned threads")).toBeDefined();
      expect(fold("Recents")).toBeDefined();
      if (fold("Recents").getAttribute("aria-expanded") === "false") {
        await act(async () => { fold("Pinned threads").click(); fold("Recents").click(); });
      }
      expect(host.querySelector("[data-dots-pinned-threads]")?.textContent).toContain("Server move");
      expect(host.querySelector("[data-recent-threads]")?.textContent).toContain("Nightly backups");
    }
  });

  it.each([false, true])("moves and hides work independently of Projects in Customize (Unread row: %s)", async (unread) => {
    interfaceLayoutChoice.set("dots");
    projectsSwitch.set("on");
    const iris = state.bots[1];
    iris.unread = iris.tasks![0].unread = unread;
    await draw();
    act(() => customize.begin());
    const drawn = ["unreadFilter", "projects", "dots-work"].filter(id => unread || id !== "unreadFilter");
    const blocks = () => [...host.querySelectorAll<HTMLElement>("[data-ui-movable-block]")]
      .map(node => node.dataset.uiMovable!).filter(id => ["projects", "unreadFilter", "dots-work"].includes(id));
    const moveWorkUp = () => act(() => host.querySelector<HTMLButtonElement>('[data-ui-movable="dots-work"] > [data-ui-movable-bar] [data-ui-movable-step="up"]')!.click());
    expect(blocks()).toEqual(drawn);
    // One press passes one drawn neighbour, the Unread row included.
    if (unread) {
      moveWorkUp();
      expect(blocks()).toEqual(["unreadFilter", "dots-work", "projects"]);
    }
    moveWorkUp();
    expect(blocks()).toEqual(["dots-work", ...drawn.filter(id => id !== "dots-work")]);
    act(() => host.querySelector<HTMLButtonElement>('[data-ui-movable-hide="dots-work"]')!.click());
    expect(host.querySelector("[data-dots-work]")).toBeNull();
    expect(host.querySelector("[data-sidebar-projects]")).not.toBeNull();
    if (!unread) return;
    act(() => host.querySelector<HTMLButtonElement>('[data-ui-movable-hide="unreadFilter"]')!.click());
    expect(blocks()).toEqual(["projects"]);
  });

  it("draws the two groups in place of the roster, which waits in a folded Bots and rooms", async () => {
    interfaceLayoutChoice.set("dots");
    state.bots[1].unread = true;
    state.bots[0].tasks![1].lastAutoPlace = "cloud";
    await draw();
    expect(list()!.querySelectorAll("[data-dots-work]")).toHaveLength(2);
    expect(list()!.querySelector("[data-sidebar-bot-row], [data-sidebar-section-id='section:Ops']")).toBeNull();
    const roster = () => [...list()!.querySelectorAll<HTMLButtonElement>("[data-dots-roster] [data-sidebar-section-header]")][0];
    expect(roster().textContent).toContain("Bots and rooms");
    expect(roster().getAttribute("aria-expanded")).toBe("false");
    expect(roster().querySelector("[data-section-count]")?.textContent).toBe("2");
    expect(roster().textContent).toContain("1 unread");
    await act(async () => { roster().click(); });
    expect([...list()!.querySelectorAll("[data-sidebar-bot-row]")].map(row => row.getAttribute("data-sidebar-bot-row"))).toEqual(["atlas", "iris"]);
  });

  it("moves and hides the folded roster in Customize, and names both Dots blocks", async () => {
    interfaceLayoutChoice.set("dots");
    await draw();
    act(() => customize.begin());
    const label = (id: string) => host.querySelector(`[data-ui-movable-block][data-ui-movable="${id}"]`)?.getAttribute("aria-label");
    expect(label("dots-work")).toBe("Computer and cloud conversations");
    expect(label("dots-roster")).toBe("Bots and rooms");
    const blocks = () => [...host.querySelectorAll<HTMLElement>("[data-ui-movable-block]")].map(node => node.dataset.uiMovable);
    act(() => host.querySelector<HTMLButtonElement>('[data-ui-movable="dots-roster"] > [data-ui-movable-bar] [data-ui-movable-step="up"]')!.click());
    expect(blocks().indexOf("dots-roster")).toBeLessThan(blocks().indexOf("dots-work"));
    act(() => host.querySelector<HTMLButtonElement>('[data-ui-movable-hide="dots-roster"]')!.click());
    expect(host.querySelector("[data-dots-roster], [data-sidebar-bot-row]")).toBeNull();
  });

  it("shows only populated groups and keeps the last Auto place for inactive threads", async () => {
    interfaceLayoutChoice.set("dots");
    const owner = state.bots[0];
    for (const task of owner.tasks!) task.lastAutoPlace = "cloud";
    await draw();
    expect(list()!.querySelector('[data-dots-work="local"]')).toBeNull();
    expect(list()!.querySelectorAll('[data-dots-work="cloud"] button')).toHaveLength(2);
    owner.messages = [{ id: "move", role: "bot", kind: "activity", at: 2,
      tool: { name: "sagax-computer__computer_select", input: '{"target":"this_computer"}', ok: true } }];
    await draw();
    expect(list()!.querySelector('[data-dots-work="local"] button')?.textContent).toContain("This week's tickets");
    expect(list()!.querySelector('[data-dots-work="cloud"] button')?.textContent).toContain("Server move");
    owner.tasks = [];
    await draw();
    expect(list()!.querySelector("[data-dots-work]")).toBeNull();
  });

  it("uses the engine order only before the first Auto run", async () => {
    const { dotsWork } = await import("./DotsWorkList");
    const owner = state.bots[0];
    const [first, second] = owner.tasks!;
    second.lastAutoPlace = "cloud";
    const status = { connected: true, desktops: [{ id: "first", online: true, name: "Desk" }] } as DesktopBridgeStatus;
    expect(dotsWork(owner, status, "viewer", true)).toEqual({ local: [first], cloud: [second] });
    first.autoStartPreference = "cloud";
    expect(dotsWork(owner, status, "viewer", true).cloud).toEqual([first, second]);
    delete first.autoStartPreference;
    expect(dotsWork(owner, { ...status, order: ["cloud", "computer:desk"] }, "viewer", true).cloud).toEqual([first, second]);
    owner.computerOrder = ["cloud"];
    expect(dotsWork(owner, status, "viewer", true).cloud).toEqual([first, second]);
    second.lastAutoPlace = "local_vm";
    expect(dotsWork(owner, null, "viewer", true)).toEqual({ local: [second], cloud: [first] });
    second.surface = "cloud";
    expect(dotsWork(owner, null, "viewer", true).cloud).toEqual([first, second]);
  });

  it("dates local and cloud work by last activity or creation", async () => {
    interfaceLayoutChoice.set("dots");
    const tasks = state.bots[0].tasks!;
    tasks[0].surface = "local";
    tasks[0].updatedAt = new Date(2026, 3, 12).getTime();
    tasks[1].surface = "cloud";
    delete tasks[1].updatedAt;
    tasks[1].createdAt = new Date(2026, 2, 9).getTime();
    await draw();
    const dates = [...host.querySelectorAll("[data-dots-work] time")];
    expect(dates.map(date => date.textContent)).toEqual(["Apr 12, 2026", "Mar 9, 2026"]);
    act(() => customize.begin());
    act(() => host.querySelector<HTMLButtonElement>('[data-ui-movable-hide="dots-work-date"]')!.click());
    expect(host.querySelector("[data-dots-work] time")).toBeNull();
    expect(host.querySelector('[data-dots-work="cloud"]')?.textContent).toContain("Server move");
  });

  it("shows the selected bot's work and resumes its cloud thread", async () => {
    interfaceLayoutChoice.set("dots");
    const tasks = state.bots[0].tasks!;
    tasks[0].surface = "local";
    tasks[0].busy = true;
    tasks[1].surface = "cloud";
    state.bots[1].computer = "cloud";
    await draw();
    expect(host.querySelector("[data-dots-work]")!.textContent).not.toContain("Nightly backups");
    expect(host.querySelector('[data-dots-work="local"] [aria-current]')?.textContent).toContain("Active");
    const cloud = host.querySelector<HTMLButtonElement>('[data-dots-work="cloud"] button')!;
    expect(cloud.textContent).toContain("Server move");
    // #10050: a title sits on the sidebar, so it takes the sidebar's ink, not the page's
    const titles = [...host.querySelectorAll("[data-dots-work] h3")];
    expect(titles.map((title) => title.classList.contains("text-sidebar-ink"))).toEqual([true, true]);
    await act(async () => { cloud.click(); });
    expect(dispatched).toContainEqual({ type: "focusMessage", threadId: "t-atlas-2", messageId: "", segment: true });
  });

  const rowOf = (title: string) => [...host.querySelectorAll<HTMLButtonElement>("[data-dots-work] button")].find(row => row.textContent?.includes(title))!;
  const marked = () => [...host.querySelectorAll("[data-dots-work] [aria-current]")].map(row => row.getAttribute("title"));

  it("opens an earlier topic inside the one conversation and marks its row", async () => {
    interfaceLayoutChoice.set("dots");
    await draw();
    await act(async () => { rowOf("Server move").click(); });
    await draw();
    // The conversation scrolls back to the topic; the live thread stays.
    expect(dispatched.filter(action => action.type === "switchTask")).toEqual([]);
    expect(state.focusMessage).toMatchObject({ threadId: "t-atlas-2", segment: true });
    expect(state.bots[0].threadId).toBe("t-atlas");
    expect(marked()).toEqual(["Server move"]);

    await act(async () => { rowOf("This week's tickets").click(); });
    await draw();
    expect(state.focusMessage).toMatchObject({ threadId: "t-atlas", segment: true });
    expect(marked()).toEqual(["This week's tickets"]);
  });

  it("marks the live conversation again once the person writes or leaves", async () => {
    interfaceLayoutChoice.set("dots");
    await draw();
    await act(async () => { rowOf("Server move").click(); });
    await draw();
    state.bots[0].messages = [...state.bots[0].messages!, { id: "asked", role: "user", kind: "text", text: "Go on.", at: 40 }] as never;
    await draw();
    expect(marked()).toEqual(["This week's tickets"]);

    await act(async () => { rowOf("Server move").click(); });
    state = { ...state, activeView: "routines" };
    await draw();
    state = { ...state, activeView: "chat" };
    await draw();
    expect(marked()).toEqual(["This week's tickets"]);
  });

  it("switches to the thread of a row when threads are shown", async () => {
    interfaceLayoutChoice.set("dots");
    setShowThreads(true);
    await draw();
    await act(async () => { rowOf("Server move").click(); });
    expect(dispatched).toEqual([{ type: "switchTask", botId: "atlas", threadId: "t-atlas-2" }]);
  });

  it("keeps the status on one line beside a long title", async () => {
    interfaceLayoutChoice.set("dots");
    state.bots[0].tasks![0].busy = true;
    await draw();
    const label = [...rowOf("This week's tickets").querySelectorAll("span")].at(-1)!;
    expect(label.textContent).toBe("Active");
    expect(label.classList.contains("shrink-0") && label.classList.contains("whitespace-nowrap")).toBe(true);
  });

  it("filters by connected computer and keeps independent cloud work available", async () => {
    const { dotsWork } = await import("./DotsWorkList");
    const owner = state.bots[0];
    owner.computer = "local";
    owner.host = { kind: "machine", userId: "viewer", deviceId: "first" };
    owner.tasks![1].surface = "cloud";
    const status = { connected: true, desktops: [{ id: "first", online: true, name: "Desk" }] } as DesktopBridgeStatus;
    expect(dotsWork(owner, status, "viewer", true).local).toEqual([owner.tasks![0]]);
    expect(dotsWork(owner, null, "viewer", true).cloud).toEqual([owner.tasks![1]]);
    expect(dotsWork(owner, null, "viewer", true).local).toEqual([]);
    expect(dotsWork(owner, { ...status, devices: [] }, "viewer", true).local).toEqual([]);
    status.desktops[0].id = "second";
    expect(dotsWork(owner, status, "viewer", true).local).toEqual([]);
    owner.tasks![1].archivedAt = 40;
    expect(dotsWork(owner, status, "viewer", true).cloud).toEqual([]);
  });

  it("groups new solo conversations on this computer without a cloud heading", async () => {
    interfaceLayoutChoice.set("dots");
    state.bots[0].messages = [];
    await draw();
    expect(list()!.querySelectorAll('[data-dots-work="local"] button')).toHaveLength(2);
    expect(list()!.querySelector('[data-dots-work="cloud"]')).toBeNull();
  });

  it("the rail's toggle folds the list into the rail, and Home brings it back on the conversation", async () => {
    interfaceLayoutChoice.set("dots");
    state = { ...state, activeView: "routines" };
    await draw();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    await act(async () => { toggle().click(); });
    expect(list()).toBeNull();
    expect(rail()).not.toBeNull();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    await act(async () => { rail()!.querySelector<HTMLElement>('[data-sidebar-place="home"]')!.click(); });
    expect(dispatched).toContainEqual({ type: "showChat" });
    expect(list()).not.toBeNull();
  });

  it("a medium window shows the rail alone, a phone-width one today's drawer", async () => {
    interfaceLayoutChoice.set("dots");
    await draw();
    await resize(700);
    expect(rail()).not.toBeNull();
    expect(list()).toBeNull();
    await resize(390);
    expect(rail()).toBeNull();
    expect(list()!.dataset.sidebarLayout).toBe("drawer");
    expect(list()!.querySelector("[data-dots-list-head]")).toBeNull();
  });

  it("the rail takes New and Search once the list that heads them is gone (#10220)", async () => {
    interfaceLayoutChoice.set("dots");
    await draw();
    expect(places(rail())).toEqual(["home", "pages", "routines"]);
    await resize(700);
    expect(places(rail())).toEqual(["home", "new", "search", "pages", "routines"]);
    await act(async () => { rail()!.querySelector<HTMLElement>('[data-sidebar-place="new"]')!.click(); });
    expect(compose).toHaveBeenCalledTimes(1);
    await resize(1338);
    await act(async () => { toggle().click(); });
    expect(places(rail())).toEqual(["home", "new", "search", "pages", "routines"]);
  });

  it("a phone drawer draws the rail's places above the list, and More (#10220)", async () => {
    interfaceLayoutChoice.set("dots");
    state = { ...state, activeView: "routines" };
    viewport.width = 390;
    await draw();
    const drawn = () => host.querySelector<HTMLElement>("[data-dots-drawer-places]")!;
    expect(places(drawn())).toEqual(["home", "pages", "routines"]);
    await act(async () => { drawn().querySelector<HTMLElement>('[data-sidebar-place="home"]')!.click(); });
    await act(async () => { drawn().querySelector<HTMLElement>('[data-sidebar-place="pages"]')!.click(); });
    expect(dispatched).toEqual([{ type: "showChat" }, { type: "showPublishedPages" }]);
    await act(async () => { drawn().querySelector<HTMLElement>("[data-places-more]")!.closest("button")!.click(); });
    expect([...document.querySelectorAll<HTMLElement>('[role="menu"] [data-menu-key]')].map((item) => item.dataset.menuKey)).toEqual(["team-map", "memory", "achievements"]);
  });

  it("the places of the rail and of its list head are hidden from Customize (#10220)", async () => {
    interfaceLayoutChoice.set("dots");
    await draw();
    act(() => customize.begin());
    const hide = (id: string) => host.querySelector<HTMLButtonElement>(`[data-ui-movable-hide="${id}"]`)!;
    for (const id of ["pages", "routines", "capabilities", "new", "search"]) expect(hide(id), id).not.toBeNull();
    expect(host.querySelector('[data-ui-movable="home"]')).toBeNull();
    act(() => hide("pages").click());
    expect(places(rail())).toEqual(["home", "routines"]);
    act(() => hide("search").click());
    expect(host.querySelector("[data-dots-list-search]")).toBeNull();
  });

  it("the default layout draws no rail and the sidebar as before", async () => {
    await draw();
    expect(rail()).toBeNull();
    expect(host.querySelector("[data-dots-list-head], [data-dots-folds]")).toBeNull();
    expect(list()!.dataset.sidebarDensity).toBe("comfortable");
    expect(list()!.querySelector("[data-sidebar-account-row]")).not.toBeNull();
  });
});

it("never mirrors pinned unread replies on Home", async () => {
  interfaceLayoutChoice.set("dots");
  state.bots[1]!.tasks![0]!.pinned = true;
  await draw();
  expect(host.querySelector("[data-icon-rail-unread]")).toBeNull();
});
