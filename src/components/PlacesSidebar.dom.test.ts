// @vitest-environment happy-dom
import { drag, key, press } from "./ui-customize/customize-driver.fixture";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot, Group } from "@/state/store";

const fixture = vi.hoisted(() => ({ waiting: 0, progress: false, strip: false }));
vi.mock("@/lib/approvals-inbox", async (original) => ({
  ...await original<typeof import("@/lib/approvals-inbox")>(),
  useInboxCount: () => fixture.waiting,
}));
vi.mock("@/lib/updater", async (original) => ({
  ...await original<typeof import("@/lib/updater")>(),
  useUpdaterState: () => fixture.progress ? { status: "downloading", percent: 42 } : null,
}));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ sidebarInStrip: fixture.strip, capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other", label: "Browser" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { closeInboxTray, inboxTrayOpen } = await import("@/lib/inbox-tray");
const { setShowRoutinesBadge } = await import("@/lib/routines-badge-preferences");
const { CommandPalette } = await import("./CommandPalette");
const { AppSidebar } = await import("./AppSidebar");
const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { setLocale, t } = await import("@/lib/i18n");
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
const { UiCustomizeChrome, UiCustomizeProvider, useUiCustomize } = await import("./ui-customize");
let customize: ReturnType<typeof useUiCustomize>;
function Probe() {
  customize = useUiCustomize();
  return null;
}
async function draw(layout: import("@/lib/interface-layout").InterfaceLayoutId = "claude", palette = false, drawer?: (open: boolean) => void) {
  await act(async () => { interfaceLayoutChoice.set(layout); });
  const sidebar = createElement(AppSidebar, { drawerOpen: Boolean(drawer), onDrawerOpenChange: drawer ?? (() => {}), composeOpen: false, onCompose: () => {} });
  await act(async () => { root.render(createElement(BotEditorStore, { value: { state, dispatch, ...commands } as never, children: palette ? createElement("div", null, sidebar, createElement(CommandPalette)) : createElement(UiCustomizeProvider, null, sidebar, createElement(Probe), createElement(UiCustomizeChrome)) })); });
}

async function drawDrawer() {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
  const drawer = vi.fn();
  await draw("claude", false, drawer);
  return drawer;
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
  fixture.waiting = 0;
  fixture.progress = false;
  fixture.strip = false;
  closeInboxTray();
  setShowRoutinesBadge(false);
  setLocale("en");
  interfaceLayoutChoice.set("sagax");
  projectsSwitch.set("off");
  setWebPanels([]);
  setSidebarDensity("comfortable");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the Claude layout's left column", () => {
  it.each(["chat", "code"] as const)("closes the drawer on the active %s mode", async (mode) => {
    state = { ...state, activeView: mode };
    const drawer = await drawDrawer();
    const button = q(`[data-places-mode='${mode}']`)!;
    expect(button.getAttribute("aria-pressed")).toBe("true");
    await act(async () => { button.click(); });
    expect(drawer).toHaveBeenCalledWith(false);
  });

  it("closes the drawer on the current recent conversation", async () => {
    const drawer = await drawDrawer();
    const row = q("[data-recent-threads] [data-sidebar-thread-row='t-atlas']")!;
    expect(row.getAttribute("aria-current")).toBe("page");
    await act(async () => { row.click(); });
    expect(drawer).toHaveBeenCalledWith(false);
  });

  it("holds collapse, back, forward and the two modes in the title bar (#10941)", async () => {
    await draw();
    expect(all("[data-places-titlebar] button.ui-press")).toHaveLength(5);
    expect(q("[data-sidebar-window-dots]")).toBeNull();
    expect([...q("[data-places-titlebar]")!.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")))
      .toEqual(["Collapse sidebar", "Back", "Forward", "Chat", "Code"]);
    expect(all("[data-places-mode]").map((mode) => mode.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    await act(async () => { q("[data-places-mode='code']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "showCode" });
    await draw();
    await act(async () => { q("[data-places-mode='chat']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "showChat" });
    // Collapsing the wide column leaves only the opening control.
    await act(async () => { q<HTMLButtonElement>("[data-places-collapse]")!.click(); });
    await draw();
    expect(q("aside[data-sidebar]")).toBeNull();
    expect(document.activeElement).toBe(q("[data-places-expand]"));
    await act(async () => { q("[data-places-expand]")!.click(); });
    expect(document.activeElement).toBe(q("[data-places-collapse]"));
    expect(q("[data-places-titlebar]")).not.toBeNull();
  });

  // #11827: the one tooltip reads the chord from the control (src/lib/tip-layer.ts)
  it("names its chord on every control that has one, and the same bell names none in another layout", async () => {
    vi.stubGlobal("ogb", { platform: "darwin" });
    await draw();
    const chords = () => Object.fromEntries(["[data-places-collapse]", "[data-history-back]", "[data-history-forward]", "[data-sidebar-inbox-bell]", "[data-places-mode='chat']"]
      .map((control) => [control, q(control)?.getAttribute("aria-keyshortcuts") ?? null]));
    expect(chords()).toEqual({
      "[data-places-collapse]": "Meta+B", "[data-history-back]": "Meta+[", "[data-history-forward]": "Meta+]", "[data-sidebar-inbox-bell]": "Meta+Shift+E", "[data-places-mode='chat']": null,
    });
    for (const layout of ["sagax", "grok", "dots"] as const) {
      await draw(layout);
      expect(chords()["[data-sidebar-inbox-bell]"], layout).toBeNull();
    }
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
    expect(all("[data-recent-threads] [data-sidebar-thread-row]").map((row) => row.dataset.sidebarThreadRow)).toEqual(["t-atlas", "t-nova", "t-rune", "t-old"]);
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
  // conversation show there, each with its owner and its own row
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

  it.each([0, 2])("opens the inbox from the foot with %i pending", async (waiting) => {
    fixture.waiting = waiting;
    await draw();
    const foot = q("[data-places-foot]")!;
    const bell = q("[data-places-foot] [data-sidebar-inbox-bell]")!;
    expect(bell.dataset.inboxCount).toBe(String(waiting));
    await act(async () => bell.click());
    expect(inboxTrayOpen()).not.toBeNull();
    await act(async () => bell.click());
    expect(inboxTrayOpen()).toBeNull();
    if (waiting) {
      await act(async () => q("[data-avatar-approvals='2']")!.click());
      expect(inboxTrayOpen()).not.toBeNull();
    }
    expect(q("[data-sidebar-place='search']")!.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q("[data-sidebar-connect-apps]")).toBeNull();
  });

  it.each(["sagax", "grok", "dots"] as const)("keeps the original folded %s sidebar", async layout => {
    setSidebarDensity("icons");
    await draw(layout);
    expect(q("[data-places-expand]")).toBeNull();
    expect(q('[data-ui-movable="placesInbox"]')).toBeNull();
    const bells = all("[data-sidebar-inbox-bell]");
    expect(bells).toHaveLength(1);
    expect(bells[0]!.matches('[data-sidebar-rail-bare][data-inbox-count="0"]')).toBe(true);
    expect(bells[0]!.querySelector("[data-inbox-badge]")).toBeNull();
    const { SidebarThreadRow } = await import("./SidebarThreadRow");
    await act(async () => root.render(createElement(SidebarThreadRow, {
      task: { threadId: "weekly", title: "Weekly report" }, bubble: true, groupName: "Ops",
      ownerId: "ops", current: false, onSelect: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(), locale: "en",
    })));
    expect(q("[data-thread-owner]")?.className).toBe("sr-only");
  });

  it("moves and hides the folded Inbox in Customize", async () => {
    setSidebarDensity("icons");
    await draw();
    act(() => customize.begin());
    const bell = q('[data-ui-movable="placesInbox"]')!;
    expect(bell).not.toBeNull();
    expect(bell.parentElement!.classList.contains("bottom-4")).toBe(true);
    key("placesInbox", "ArrowUp");
    expect(q('[data-ui-movable="placesInbox"]')!.parentElement!.classList.contains("top-3")).toBe(true);
    press("placesInbox", "eye");
    expect(q("[data-sidebar-inbox-bell]")).toBeNull();
    expect(q("[data-places-expand]")).not.toBeNull();
  });

  // ShellLayout puts the chat header in a wrapper beside the sidebar, not in a
  // direct sibling: the folded column's clearance has to reach it there.
  function shellHeader() {
    host.insertAdjacentHTML("beforeend", '<div><div class="contents"><div class="app-content-frame"><div class="content-topbar"></div></div></div></div>');
    const header = q(".content-topbar")!;
    // the left padding, in px, that the floating controls give this header
    return () => Math.max(0, ...all("[class*='content-topbar']").flatMap(control => [...control.classList].map(name => {
      const rule = /^\[&(.+)\]:pl-(\d+)!$/.exec(name);
      if (!rule) return 0;
      control.setAttribute("data-probe", "");
      const reaches = header.matches("[data-probe]" + rule[1]!.replaceAll("_", " "));
      control.removeAttribute("data-probe");
      return reaches ? Number(rule[2]) * 4 : 0;
    })));
  }

  it("keeps the chat header clear of the folded Inbox and expand button", async () => {
    setSidebarDensity("icons");
    await draw();
    const clearance = shellHeader();
    // the expand button ends 41px from the edge, the bell 48px
    expect(clearance()).toBeGreaterThanOrEqual(48);
    act(() => customize.begin());
    key("placesInbox", "ArrowUp");
    // the same room in the mode as after it: entering and leaving move nothing
    const inMode = clearance();
    expect(inMode).toBeGreaterThanOrEqual(56);
    await act(async () => customize.save());
    expect(clearance()).toBe(inMode);
  });

  // The Mac window draws its own sidebar button at left-20: 28px wide.
  // The bell must start past it.
  it("places the top Inbox past the Mac window's sidebar button", async () => {
    fixture.strip = true;
    setSidebarDensity("icons");
    await draw();
    const clearance = shellHeader();
    const bellStart = () => Number(/(?:^| )left-(\d+)(?: |$)/.exec(q('[data-ui-movable="placesInbox"]')!.parentElement!.className)![1]) * 4;
    act(() => customize.begin());
    key("placesInbox", "ArrowUp");
    const inMode = [bellStart(), clearance()];
    await act(async () => customize.save());
    expect([bellStart(), clearance()]).toEqual(inMode);
    expect(bellStart()).toBeGreaterThanOrEqual(80 + 28);
    expect(clearance()).toBeGreaterThanOrEqual(bellStart() + 36);
  });

  it("leaves the chat header alone when nothing floats over it", async () => {
    fixture.strip = true;
    setSidebarDensity("icons");
    await draw();
    expect(shellHeader()()).toBe(0);
  });

  it("reserves a flex slot for actions beside the owner and unread mark", async () => {
    const { SidebarThreadRow } = await import("./SidebarThreadRow");
    await act(async () => root.render(createElement(SidebarThreadRow, {
      task: { threadId: "weekly", title: "Weekly report", unread: true }, bubble: true, groupName: "Ops",
      ownerId: "ops", current: false, onSelect: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(), locale: "en",
    })));
    const row = q("[data-thread-owner]")!.closest("button")!.parentElement!;
    expect(row.querySelector("[data-thread-unread]")).not.toBeNull();
    const actions = row.querySelector("button[aria-expanded]")!;
    expect(actions.classList.contains("shrink-0")).toBe(true);
    expect(actions.classList.contains("absolute")).toBe(false);
  });

  it("shows and hides the conversation owner names from the Recents menu, a screen reader and the tooltip always saying them (#10941)", async () => {
    await draw();
    const owner = () => q("[data-recent-threads] [data-thread-owner]")!;
    const toggle = async () => {
      await act(async () => { q("[data-recent-threads] button[aria-haspopup]")!.click(); });
      await act(async () => { document.querySelector<HTMLElement>("[data-menu-key='owner-names']")!.click(); });
    };
    expect(owner().className).toBe("sr-only");
    expect(owner().textContent).toBe("Atlas");
    expect(q("[data-recent-threads] [data-sidebar-thread-row='t-atlas']")!.title).toContain("Atlas");
    await toggle();
    expect(owner().classList.contains("sr-only")).toBe(false);
    await toggle();
    expect(owner().className).toBe("sr-only");
  });

  it("opens the inbox from the folded column with nothing waiting", async () => {
    setSidebarDensity("icons");
    await draw();
    const bell = q("[data-sidebar-inbox-bell]");
    expect(bell).not.toBeNull();
    expect(bell!.querySelector("[data-inbox-badge]")).toBeNull();
    await act(async () => bell!.click());
    expect(inboxTrayOpen()).not.toBeNull();
  });

  it("names the owner of every conversation, so matching titles are told apart", async () => {
    state.bots = state.bots.map(bot => ({ ...bot, tasks: bot.tasks?.map(task => ({ ...task, title: "Weekly report" })) }));
    await draw();
    const owners = all("[data-recent-threads] [data-thread-owner]");
    expect(owners.map(owner => owner.textContent)).toEqual(["Atlas", "Nova", "Rune", "Atlas"]);
  });

  it("moves and hides More among the Claude destinations", async () => {
    await draw();
    act(() => customize.begin());
    const more = q('[data-places-list] [data-ui-movable="more"]');
    expect(more).not.toBeNull();
    key("more", "ArrowUp");
    expect(all("[data-places-list] [data-ui-zone=places]").map(el => el.dataset.uiMovable).slice(-2)).toEqual(["more", "capabilities"]);
    press("more", "eye");
    expect(q("[data-places-more]")).toBeNull();
  });

  it("moves Recents above Pinned and hides either section independently", async () => {
    await draw();
    act(() => customize.begin());
    press("placesRecents", "up");
    expect(all("[data-places-pinned], [data-recent-threads]")[0]).toBe(q("[data-recent-threads]"));
    press("placesPinned", "eye");
    expect(q("[data-places-pinned]")).toBeNull();
    expect(q("[data-recent-threads]")).not.toBeNull();
    press("placesRecents", "eye");
    expect(q("[data-recent-threads]")).toBeNull();
  });

  const history = () => customize.draft.zones.sidebar.order.filter(id => id === "placesMore" || id === "placesAll");

  it("drags a history action without dragging its parent section", async () => {
    await draw();
    act(() => customize.begin());
    drag("placesAll", "placesMore");
    expect(history()).toEqual(["placesAll", "placesMore"]);
    expect(all("[data-places-pinned], [data-recent-threads]")[0]).toBe(q("[data-places-pinned]"));
  });

  it("orders and hides the history actions in Customize even with a short history", async () => {
    await draw();
    act(() => customize.begin());
    // A short history draws neither: Customize still sets both, from its trays.
    expect(all("[data-show-more], [data-show-library]")).toHaveLength(0);
    expect(history()).toEqual(["placesMore", "placesAll"]);
    press("placesAll", "up");
    expect(history()).toEqual(["placesAll", "placesMore"]);
    press("placesMore", "eye");
    expect(history()).toEqual(["placesAll"]);
    expect(q("[data-recent-threads]")).not.toBeNull();
  });

  it("expands recent conversations in place before opening the full history", async () => {
    state.bots = [bot("atlas", "Atlas", { tasks: Array.from({ length: 75 }, (_, i) => ({
      threadId: "item-" + i, createdAt: at(17) - i * 60000, title: "Report " + i,
    })) as Bot["tasks"] })];
    state.groups = [];
    const drawer = await drawDrawer();
    const count = () => all("[data-recent-threads] [data-virtual-row]").length;
    expect(count()).toBe(30);
    expect(q("[data-show-more]")?.textContent).toContain(t("sidebar.places.more"));
    await act(async () => q("[data-show-more]")!.click());
    expect(count()).toBe(60);
    expect(q("[data-show-library]")).not.toBeNull();
    await act(async () => q("[data-show-more]")!.click());
    expect(count()).toBe(30);
    expect(drawer).not.toHaveBeenCalled();
    await act(async () => q("[data-show-library]")!.click());
    expect(drawer).toHaveBeenCalledWith(false);
  });

  it("opens an older conversation in chat from another page, and leaves the rest to the library's Conversations tab (#10941)", async () => {
    state.bots.push(bot("archive", "Archive", { tasks: Array.from({ length: 40 }, (_, i) => ({
      threadId: "report-" + i, createdAt: at(14) - i * 60_000, title: "Weekly report",
    })) as Bot["tasks"] }));
    state.activeView = "projects";
    await draw();
    await act(async () => q("[data-sidebar-thread-row='report-3']")!.click());
    expect(state.activeView).toBe("chat");
    expect(state.selectedId).toBe("archive");
    const selected = state.bots.find(bot => bot.id === state.selectedId)!;
    expect(selected.switchingTo).toBe("report-3");
    state = reducer(state, { type: "taskSwitched", bot: { ...selected, threadId: selected.switchingTo! } });
    await draw();
    expect(q("[data-sidebar-thread-row='report-3']")?.getAttribute("aria-current")).toBe("page");
    await act(async () => q("[data-show-library]")!.click());
    expect(actions.at(-1)).toEqual({ type: "showPublishedPages" });
    expect((await import("./LibraryView")).libraryTab.get()).toBe("chats");
  });

  it("keeps waiting approvals clickable even with the column folded", async () => {
    fixture.waiting = 1;
    setSidebarDensity("icons");
    await draw();
    await act(async () => q("[data-sidebar-inbox-bell]")!.click());
    expect(inboxTrayOpen()).not.toBeNull();
  });

  it("shows update progress and opens failed routines from the count and Scheduled", async () => {
    fixture.progress = true;
    setShowRoutinesBadge(true);
    state.routines = [{ id: "r1", botId: "atlas", enabled: true, nextRunAt: 1 }] as AppState["routines"];
    state.routineRuns = [{ status: "failed" }] as AppState["routineRuns"];
    await draw();
    expect(q("[data-places-foot] [data-percent='42']")).not.toBeNull();
    expect(q("[data-testid='place-attention-routines']")).not.toBeNull();
    await act(async () => q("[data-active-routines='1'][data-attention]")!.click());
    expect(actions.at(-1)).toEqual({ type: "showRoutines" });
    await draw();
    const item = q("[data-sidebar-place='routines']")!;
    expect(item.textContent).toBe("Scheduled");
    expect(item.getAttribute("aria-current")).toBe("page");
    await act(async () => item.click());
    expect(actions.at(-1)).toEqual({ type: "showRoutines" });
  });

  it("hides the whole column when collapsed", async () => {
    await act(async () => { setSidebarDensity("icons"); });
    await draw();
    expect(q("[data-places-rail]")).toBeNull();
    expect(q("[data-places-expand]")).not.toBeNull();
  });

  it.each(["sagax", "grok", "dots", "claude"] as const)("keeps Claude creation and organization scoped to %s", async (layout) => {
    projectsSwitch.set("on");
    await draw(layout);
    const places = all("[data-places-list='places'] [data-sidebar-place]").map(row => row.dataset.sidebarPlace);
    if (layout !== "claude") {
      expect(q("[data-places-organize]")).toBeNull();
      expect(places).not.toContain("presentation");
      return;
    }
    expect(places).toEqual(["new", "search", "projects", "library", "routines", "capabilities"]);
    const { currentDraftText } = await import("@/lib/drafts");
    for (const kind of ["markdown", "presentation", "design"] as const) {
      await act(async () => q("[data-places-organize] button")!.click());
      await act(async () => document.querySelector<HTMLElement>(`[data-menu-key='create-${kind}']`)!.click());
      const action = actions.at(-1)!;
      if (action.type !== "newTask") throw Error("Missing new conversation");
      const threadId = "demo-" + kind;
      action.onThreadCreated!(bot("atlas", "Atlas", { threadId }));
      expect(currentDraftText("bot:atlas:" + threadId)).toContain(t(`sidebar.places.${kind}`));
    }
  });

  async function createSection() {
    const input = document.querySelector<HTMLInputElement>("[data-places-name]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Weekly");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  }

  it("returns from the account menu to the standard layout", async () => {
    await draw();
    await act(async () => q("[data-sidebar-account-pill]")!.click());
    await act(async () => document.querySelector<HTMLElement>("[data-menu-key='previous-layout']")!.click());
    expect(interfaceLayoutChoice.get()).toBe("sagax");
  });

  it("keeps the drawer open when Escape belongs to the Create menu or section dialog", async () => {
    const drawer = await drawDrawer();
    await act(async () => q("[data-places-organize] button")!.click());
    expect(q("[data-places-create-menu] [role=menu]")).not.toBeNull();
    expect(q("[data-places-create-menu] [role=menu]")!.classList.contains("overflow-y-auto")).toBe(false);
    const escape = async () => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await escape();
    expect(drawer).not.toHaveBeenCalled();
    const { moveToSection } = await import("./PlacesOrganizer");
    await act(async () => moveToSection("file:report"));
    await escape();
    expect(drawer).not.toHaveBeenCalled();
  });

  it("ellipsizes section names inside their flex buttons", async () => {
    await drawDrawer();
    const { moveToSection } = await import("./PlacesOrganizer");
    await act(async () => moveToSection("file:report"));
    await createSection();
    await act(async () => moveToSection("file:report"));
    expect(document.querySelector("[role=alertdialog] button > .truncate")?.textContent).toBe("Weekly");
  });

  it("puts a library page in a section from its own menu", async () => {
    vi.stubGlobal("fetch", async (path: string) => new Response(JSON.stringify(String(path).includes("/api/pages?")
      ? { catalog: true, pages: [{ id: "report", title: "Weekly report", botId: "atlas", threadId: "t-atlas" }] }
      : {}), { headers: { "Content-Type": "application/json" } }));
    const drawer = await drawDrawer();
    // the library page's own "Move to section" (PublishedPagesPage.tsx)
    const { moveToSection } = await import("./PlacesOrganizer");
    await act(async () => moveToSection("file:report"));
    await createSection();
    expect(q("[data-places-section]")?.textContent).toContain("Weekly report");
    expect(drawer).not.toHaveBeenCalled();
    const { setLibraryPage } = await import("@/lib/library-page");
    try {
      await act(async () => q("[data-sidebar-place='file:report']")!.click());
      expect(drawer).toHaveBeenCalledWith(false);
    } finally {
      setLibraryPage(null);
    }
  });

  it("opens the sections' window from a page's menu while the column is folded (#10941)", async () => {
    setSidebarDensity("icons");
    await draw();
    expect(q("[data-places-list]")).toBeNull();
    const { moveToSection } = await import("./PlacesOrganizer");
    await act(async () => { moveToSection("file:p1"); });
    expect(document.querySelector("[data-places-name]")).not.toBeNull();
  });

  it("pins only connected apps from Library and can remove the pin", async () => {
    vi.stubGlobal("fetch", async (path: string) => new Response(JSON.stringify(String(path).includes("harness-connectors")
      ? { claude: { available: true, connectors: [{ name: "Sample", status: "connected" }, { name: "Other", status: "needs_auth" }] } }
      : {}), { headers: { "Content-Type": "application/json" } }));
    const toggle = async () => {
      await act(async () => q("[data-places-organize] button")!.click());
      expect(document.querySelector("[data-menu-key='pin:account:Other']")).toBeNull();
      await act(async () => document.querySelector<HTMLElement>("[data-menu-key='pin:account:Sample']")!.click());
    };
    await draw();
    await toggle();
    await draw("dots");
    const drawer = await drawDrawer();
    const pin = "[data-places-pinned] [data-sidebar-place='app:account:Sample']";
    await act(async () => q(pin)!.click());
    expect(actions.at(-1)).toMatchObject({ type: "togglePlugins", page: "manage", focusApps: ["account:Sample"] });
    expect(drawer).toHaveBeenCalledWith(false);
    await toggle();
    expect(q(pin)).toBeNull();
  });

  it("hides a creation shortcut without hiding projects or other formats", async () => {
    projectsSwitch.set("on");
    await draw();
    act(() => customize.begin());
    press("create-markdown", "eye");
    expect(customize.draft.zones.sidebar.hidden.filter(id => id.startsWith("create-"))).toEqual(["create-markdown"]);
  });

  it("moves a conversation into a named section and restores it after reload", async () => {
    await draw();
    await act(async () => q("[data-places-organize] button")!.click());
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(row => row.textContent?.includes(t("sidebar.section.new")));
    await act(async () => item!.click());
    await createSection();
    const heading = q("[data-places-section]")!;
    expect(heading.textContent).toContain("Weekly");
    const dataTransfer = new DataTransfer();
    await act(async () => {
      q("[data-places-item='bot:atlas:t-atlas']")!.dispatchEvent(Object.assign(new Event("dragstart", { bubbles: true }), { dataTransfer }));
      heading.dispatchEvent(Object.assign(new Event("drop", { bubbles: true }), { dataTransfer }));
    });
    await draw("grok");
    await draw();
    expect(q("[data-places-section] [data-sidebar-thread-row='t-atlas']")).not.toBeNull();
    expect(q("[data-recent-threads] [data-sidebar-thread-row='t-atlas']")).toBeNull();
  });

  it("offers project creation and navigation only when enabled", async () => {
    projectsSwitch.set("off");
    await draw();
    const menu = q("[data-places-organize] button")!;
    await act(async () => menu.click());
    expect(q("[data-sidebar-place='projects']")).toBeNull();
    expect(document.querySelector("[data-menu-key='create-project']")).toBeNull();
    expect(document.querySelector("[data-menu-key='create-design']")).not.toBeNull();
    await act(async () => menu.click());
    await act(async () => { projectsSwitch.set("on"); });
    await act(async () => { q("[data-sidebar-place='projects']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "showProjects" });
    await act(async () => menu.click());
    await act(async () => document.querySelector<HTMLElement>("[data-menu-key='create-project']")!.click());
    const input = document.querySelector("[data-project-name-field]")!;
    expect(document.activeElement).toBe(input);
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.querySelector("[data-project-name-field]")).toBeNull();
    expect(document.activeElement).toBe(q("[data-places-organize] button"));
  });

  it("starts a new conversation from New with the bot on screen, its home greeting the person (lot D3d)", async () => {
    await act(async () => { chooseThreadsView("header"); });
    await draw();
    await act(async () => { q<HTMLButtonElement>("[data-places-list] [data-sidebar-place='new']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "newTask", botId: "atlas" });
  });

  it("comes back to the conversation nothing was written in instead of leaving one behind at each New (#10941)", async () => {
    const atlas = state.bots.find((each) => each.id === "atlas")!;
    atlas.tasks = [...atlas.tasks!, { threadId: "t-blank", title: "New thread", createdAt: at(17, 11), updatedAt: at(17, 11) }] as Bot["tasks"];
    await draw();
    // New's own page is not a conversation yet: the list does not name it
    expect(q("[data-sidebar-thread-row='t-blank']")).toBeNull();
    await act(async () => { q("[data-sidebar-place='new']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "switchTask", botId: "atlas", threadId: "t-blank" });
    state = { ...state, bots: state.bots.map((each) => each.id === "atlas" ? { ...each, threadId: "t-blank", switchingTo: undefined, messages: [] } : each) } as AppState;
    await draw();
    await act(async () => { q("[data-sidebar-place='new']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "select", id: "atlas" });
    // one word in it, and it is a conversation like the others
    state = { ...state, bots: state.bots.map((each) => each.id === "atlas" ? { ...each, tasks: each.tasks!.map((task) => task.threadId === "t-blank" ? { ...task, updatedAt: at(17, 12) } : task) } : each) } as AppState;
    await draw();
    expect(q("[data-sidebar-thread-row='t-blank']")).not.toBeNull();
    await act(async () => { q("[data-sidebar-place='new']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "newTask", botId: "atlas" });
  });

  it.each(["markdown", "presentation", "design"])("dismisses the drawer when starting a %s draft", async kind => {
    const drawer = await drawDrawer();
    await act(async () => q("[data-places-organize] button")!.click());
    expect(drawer).not.toHaveBeenCalled();
    await act(async () => document.querySelector<HTMLElement>(`[data-menu-key='create-${kind}']`)!.click());
    expect(actions.at(-1)?.type).toBe("newTask");
    expect(drawer).toHaveBeenCalledWith(false);
  });

  it("keeps the drawer through project setup and closes it on successful navigation", async () => {
    projectsSwitch.set("on");
    const drawer = await drawDrawer();
    await act(async () => q("[data-places-organize] button")!.click());
    await act(async () => document.querySelector<HTMLElement>("[data-menu-key='create-project']")!.click());
    const input = document.querySelector<HTMLInputElement>("[data-project-name-field]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Plans");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => document.querySelector<HTMLElement>("[data-project-dialog-submit]")!.click());
    const create = actions.at(-1)!;
    if (create.type !== "createProject") throw Error("Missing project creation");
    await act(async () => create.onCreated!({ id: "plans", name: "Plans" }));
    const update = actions.at(-1)!;
    if (update.type !== "updateProject") throw Error("Missing project update");
    expect(drawer).not.toHaveBeenCalled();
    await act(async () => update.onSaved!());
    expect(actions.at(-1)).toMatchObject({ type: "showProjects", projectId: "plans" });
    expect(drawer).toHaveBeenCalledWith(false);
    // The drawer is gone: focus is not pulled back onto its "+".
    expect(document.activeElement).not.toBe(q("[data-places-organize] button"));
  });

  it("closes a phone's drawer on the place already on screen too (#10941)", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
    const drawer = vi.fn();
    state = { ...state, bots: state.bots.map((item) => item.id === "atlas" ? bot("atlas", "Atlas", { tasks: [{ threadId: "t-atlas", title: "New thread", createdAt: at(17, 8), updatedAt: at(17, 8) }] as Bot["tasks"] }) : item) } as AppState;
    await draw("claude", false, drawer);
    await act(async () => { q("[data-sidebar-place='new']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "select", id: "atlas" });
    expect(drawer).toHaveBeenLastCalledWith(false);
  });

  it("never comes back from New to an empty conversation the person archived (#10941)", async () => {
    const atlas = state.bots.find((each) => each.id === "atlas")!;
    atlas.tasks = [...atlas.tasks!, { threadId: "t-blank", title: "New thread", createdAt: at(17, 11), updatedAt: at(17, 11), archivedAt: at(17, 12) }] as Bot["tasks"];
    await draw();
    await act(async () => { q("[data-sidebar-place='new']")!.click(); });
    expect(actions.at(-1)).toEqual({ type: "newTask", botId: "atlas" });
  });

  it("folds Recents, opens the library and reaches published pages", async () => {
    await draw();
    expect(q("[data-sidebar-thread-row='t-old']")).not.toBeNull();
    expect(q("[data-show-library]")).toBeNull();
    const fold = q("[data-recents-fold]")!;
    expect(fold.textContent).toBe("Recents");
    await act(async () => fold.click());
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(q("[data-sidebar-thread-row='t-old']")).toBeNull();
    await act(async () => fold.click());
    await act(async () => q("[data-sidebar-place='library']")!.click());
    expect(actions.at(-1)).toEqual({ type: "showPublishedPages" });
    await draw();
    expect(q("[data-sidebar-place='library']")!.getAttribute("aria-current")).toBe("page");
  });

  it.each([40, 500])("reaches old conversations with All time for a history of %i", async (count) => {
    state.bots = [bot("atlas", "Atlas", { tasks: Array.from({ length: count }, (_, i) => ({
      threadId: "item-" + i, createdAt: at(17 - i), title: i === 0 ? "  " : "**Report** " + i,
    })) as Bot["tasks"] })];
    state.groups = [];
    await draw();
    const rows = () => all("[data-recent-threads] [data-sidebar-thread-row]");
    expect(all("[data-recent-threads] [data-virtual-row]")).toHaveLength(30);
    expect(rows()[0]!.textContent).toContain(t("task.newShort"));
    expect(rows()[1]!.querySelector("[dir=auto]")!.textContent).toBe("Report 1");
    await act(async () => q("[data-recent-threads] button[aria-haspopup]")!.click());
    await act(async () => document.querySelector<HTMLElement>("[data-menu-key='all']")!.click());
    expect(all("[data-recent-threads] [data-virtual-row]")).toHaveLength(count);
    if (count === 40) {
      await act(async () => rows()[19]!.click());
      expect(actions.at(-1)).toMatchObject({ threadId: "item-19" });
    }
  });

  it("opens search and returns to the trigger on Escape", async () => {
    await draw("claude", true);
    const search = q("[data-sidebar-place='search']")!;
    await act(async () => { search.focus(); search.click(); });
    const input = q("[data-command-palette] input")!;
    expect(document.activeElement).toBe(input);
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(q("[data-command-palette]")).toBeNull();
    expect(document.activeElement).toBe(search);
  });

  it("keeps Tab inside the search window, past the rows its field drives (#10941)", async () => {
    await draw("claude", true);
    await act(async () => { q("[data-sidebar-place='search']")!.click(); });
    const types = all("[data-search-type]");
    expect(all("[data-command-palette] [role=option]").length).toBeGreaterThan(0);
    types.at(-1)!.focus();
    await act(async () => { types.at(-1)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(q("[data-command-palette] input"));
  });

  it("reaches projects, the library and More from the medium rail", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: Number(/min-width:\s*(\d+)px/.exec(query)?.[1]) <= 700,
      addEventListener() {}, removeEventListener() {},
    }));
    projectsSwitch.set("on");
    await draw();
    await act(async () => q("[data-places-rail] [data-sidebar-place='projects']")!.click());
    expect(actions.at(-1)).toEqual({ type: "showProjects" });
    await act(async () => q("[data-places-rail] [data-sidebar-place='library']")!.click());
    expect(actions.at(-1)).toEqual({ type: "showPublishedPages" });
    await act(async () => q("[data-places-rail] button[aria-label='More']")!.click());
    await act(async () => document.querySelector<HTMLElement>("[data-menu-key='team-map']")!.click());
    expect(actions.at(-1)).toEqual({ type: "showTeamMap" });
  });

  it("draws one icon per destination on the medium rail (#10521)", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: Number(/min-width:\s*(\d+)px/.exec(query)?.[1]) <= 700,
      addEventListener() {}, removeEventListener() {},
    }));
    projectsSwitch.set("on");
    await draw();
    // icons alone there: no two places may look alike
    const icon = (key: string) => q(`[data-places-rail] [data-sidebar-place='${key}'] svg`)!.getAttribute("class")!;
    const shape = (key: string) => icon(key).split(" ").find((name) => name.startsWith("lucide-"))!;
    const places = all("[data-places-rail] [data-sidebar-place]").map((row) => row.dataset.sidebarPlace!);
    expect(new Set(places.map(shape)).size).toBe(places.length);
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
    expect(all("[data-recent-threads] [data-sidebar-thread-row]")).toHaveLength(4);
    vi.setSystemTime(at(30));
    await choose("all");
    expect(q("[data-recent-threads]")!.getAttribute("aria-label")).toBe("All time");
    expect(all("[data-recent-threads] [data-sidebar-thread-row]")).toHaveLength(4);
    await choose("latest");
    expect(all("[data-recent-threads] [data-sidebar-thread-row]")).toHaveLength(4);
  });

  it("shows a loading state instead of an empty list while the bots are still loading", async () => {
    const { hydrated: _loaded, ...waiting } = state;
    state = { ...waiting, bots: [], groups: [] };
    await draw();
    const recent = q("[data-recent-threads]")!;
    expect(recent.textContent).not.toContain(t("sidebar.places.empty"));
    expect(recent.querySelector("[data-places-loading]")!.textContent).toContain(t("botPanel.loading"));
    state = { ...state, hydrated: true } as AppState;
    await draw();
    expect(q("[data-places-loading]")).toBeNull();
    expect(q("[data-recent-threads]")!.textContent).toContain(t("sidebar.places.empty"));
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

it("opens More on hover without taking focus and stays open across the portal", async () => {
  await draw();
  const trigger = q("[data-places-more]")!.closest("button")!;
  const previous = document.activeElement;
  vi.useRealTimers();
  vi.useFakeTimers();
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  trigger.parentElement!.dispatchEvent(new Event("pointerenter"));
  await wait(119);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await wait(1);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(previous);
  trigger.parentElement!.dispatchEvent(new Event("pointerleave"));
  const panel = document.getElementById(trigger.getAttribute("aria-controls")!)!;
  panel.dispatchEvent(new Event("pointerenter"));
  await wait(300);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  panel.dispatchEvent(new Event("pointerleave"));
  await wait(180);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});

it("never opens More under a pointer that is dragging, and still opens it after (#11804)", async () => {
  await draw();
  vi.useRealTimers();
  vi.useFakeTimers();
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const trigger = q("[data-places-more]")!.closest("button")!;
  const root = trigger.parentElement!;
  root.dispatchEvent(new PointerEvent("pointerenter", { buttons: 1 }));
  await wait(1000);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  root.dispatchEvent(new PointerEvent("pointerleave", { buttons: 1 }));
  root.dispatchEvent(new PointerEvent("pointerenter", { buttons: 0 }));
  await wait(120);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
});

it("keeps More open while crossing slowly toward the bottom of the flyout", async () => {
  await draw();
  vi.useRealTimers();
  vi.useFakeTimers();
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const trigger = q("[data-places-more]")!.closest("button")!;
  const root = trigger.parentElement!;
  root.dispatchEvent(new Event("pointerenter"));
  await wait(120);
  const panel = document.getElementById(trigger.getAttribute("aria-controls")!)!;
  vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 100, 160, 200));
  root.dispatchEvent(new PointerEvent("pointerleave", { clientX: 150, clientY: 130 }));
  for (let i = 1; i <= 5; i++) {
    await wait(100);
    document.dispatchEvent(new PointerEvent("pointermove", { clientX: 150 + 25 * i, clientY: 130 + 24 * i }));
  }
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  panel.dispatchEvent(new Event("pointerenter"));
  await wait(300);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  panel.dispatchEvent(new Event("pointerleave"));
  await wait(180);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});
