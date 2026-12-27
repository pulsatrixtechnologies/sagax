// @vitest-environment happy-dom
// The app shell's sidebar by window width (the owner 2026-11-01, the reference app's window
// collapses its sidebar to icons at 700 px): the real AppSidebar and Sidebar
// mounted on a store, the window's width driven through matchMedia.
//   - 390 px: the drawer (menu button, scrim, Escape gives focus back), the
//     person's own density inside it;
//   - 700 px: the icons rail, automatically, with every way out of the wide
//     sidebar still reachable (names as accessible names and tooltips, the
//     footer's avatar menu and apps grid); the saved density is untouched,
//     the edge and ⌘B leave it alone;
//   - 1338 px: the person's density, restored as it was.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot } from "@/state/store";
import { useBotListDrawer } from "@/hooks/use-bot-list-drawer";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The window's width, as the media queries see it. */
const viewport = vi.hoisted(() => ({ width: 1338, lists: new Set<{ query: string; listeners: Set<() => void> }>() }));
function matchMedia(query: string) {
  const min = /min-width:\s*(\d+)px/.exec(query);
  const entry = { query, listeners: new Set<() => void>() };
  viewport.lists.add(entry);
  return {
    get matches() { return min ? viewport.width >= Number(min[1]) : false; },
    media: query,
    addEventListener: (_: string, listener: () => void) => entry.listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => entry.listeners.delete(listener),
    addListener: (listener: () => void) => entry.listeners.add(listener),
    removeListener: (listener: () => void) => entry.listeners.delete(listener),
    onchange: null,
    dispatchEvent: () => true,
  };
}

const { AppSidebar } = await import("./AppSidebar");
const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const prefs = await import("@/lib/sidebar-preferences");
const { setLocale } = await import("@/lib/i18n");
setLocale("en");

const bot = (id: string, name: string, title = ""): Bot => ({
  id, threadId: `t-${id}`, name, title, description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" },
  messages: [{ id: `m-${id}`, role: "bot", kind: "text", text: "Synthetic reply.", at: 1 }],
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: 1 }],
} as Bot);

let state: AppState;
let dispatched: Action[];
let root: Root;
let container: HTMLDivElement;

function Shell() {
  const { drawerOpen, setDrawerOpen, noteDrawerAction } = useBotListDrawer({
    selectedId: state.selectedId,
    botThread: state.bots.find((bot) => bot.id === state.selectedId)?.threadId,
    view: state.activeView,
    pluginsOpen: state.pluginsOpen,
    settingsOpen: state.settingsOpen,
  });
  return createElement("div", {
    className: "app-shell-row",
    "data-app-shell-row": "", "data-drawer-state": drawerOpen ? "open" : "closed",
    onClickCapture: drawerOpen ? noteDrawerAction : undefined,
  },
    createElement(AppSidebar, { drawerOpen, onDrawerOpenChange: setDrawerOpen, composeOpen: false, onCompose: () => {} }));
}

async function draw() {
  const dispatch = (action: Action) => { dispatched.push(action); };
  const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: createElement(Shell) })); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function resize(width: number) {
  viewport.width = width;
  await act(async () => { for (const list of viewport.lists) for (const listener of list.listeners) listener(); });
}

const aside = () => container.querySelector<HTMLElement>("aside[data-sidebar]")!;
const classes = (node: Element | null) => (node?.getAttribute("class") ?? "").split(/\s+/);
const drawerButton = () => container.querySelector<HTMLButtonElement>("[data-drawer-button]")!;
const separator = () => container.querySelector('[role="separator"]');
const row = (id: string) => container.querySelector<HTMLElement>(`[data-sidebar-bot-row="${id}"]`)!;
const section = (id: string) => container.querySelector<HTMLElement>(`[data-sidebar-section-id="${id}"]`)!;
const savedDensity = () => localStorage.getItem(prefs.SIDEBAR_DENSITY_KEY);

function drag(target: HTMLElement, type: string, dataTransfer: DataTransfer, clientY = 0) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  target.dispatchEvent(event);
  return event;
}

beforeAll(() => {
  vi.stubGlobal("matchMedia", matchMedia);
});
afterAll(() => {
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  localStorage.clear();
  viewport.width = 1338;
  dispatched = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  state = {
    ...initialState,
    connected: true,
    hydrated: true,
    selectedId: "atlas",
    config: { profile: { name: "Sample Person" } } as AppState["config"],
    bots: [bot("atlas", "Atlas", "Service desk"), bot("iris", "Iris"), bot("lina", "Lina")],
  } as AppState;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  prefs.setSidebarDensity("comfortable");
  localStorage.clear();
});

describe("the sidebar at 1338 px (wide)", () => {
  it("follows the person's full sidebar, with its edge and the wide foot", async () => {
    prefs.setSidebarDensity("comfortable");
    await draw();
    expect(aside().getAttribute("data-sidebar-layout")).toBe("own");
    expect(aside().getAttribute("data-sidebar-density")).toBe("comfortable");
    expect(aside().style.width).not.toBe(`${prefs.SIDEBAR_RAIL_WIDTH}px`);
    expect(separator()).not.toBeNull();
    expect(classes(row("atlas").querySelector("[data-sidebar-row-name]"))).not.toContain("hidden");
    // the foot: avatar and name, then the round apps grid
    expect(container.querySelector("[data-sidebar-account-row] [data-account-pill-name]")?.textContent).toBe("Sample Person");
    expect(container.querySelector("[data-sidebar-account-row] [data-sidebar-connect-apps] [data-apps-grid-icon]")).not.toBeNull();
    // #5017: the wide sidebar can collapse back to the rail
    const collapse = container.querySelector<HTMLButtonElement>("[data-sidebar-compact-toggle]");
    expect(collapse?.getAttribute("aria-label")).toBe("Collapse sidebar");
    await act(async () => { collapse!.click(); });
    expect(aside().getAttribute("data-sidebar-density")).toBe("icons");
    expect(savedDensity()).toBe("icons");
    const expand = container.querySelector<HTMLButtonElement>("[data-sidebar-compact-toggle]");
    expect(expand?.getAttribute("aria-label")).toBe("Expand sidebar");
    await act(async () => { expand!.click(); });
    expect(aside().getAttribute("data-sidebar-density")).toBe("comfortable");
    expect(savedDensity()).toBe("comfortable");
    // the drawer's controls are phone-only (CSS), and closed
    expect(classes(drawerButton())).toContain("drawer:hidden");
    expect(container.querySelector("[data-drawer-scrim]")).toBeNull();
  });

  it("orders bots inside a team from the saved order (#5024)", async () => {
    localStorage.setItem("sagax.sectionBotOrder.v1", JSON.stringify({ Ops: ["iris", "atlas"] }));
    state.sections = ["Ops"];
    state.bots = [
      bot("atlas", "Atlas", "Service desk"),
      bot("iris", "Iris"),
    ].map((entry) => ({ ...entry, section: "Ops" }));
    await draw();
    const atlas = row("atlas");
    const iris = row("iris");
    expect(iris.compareDocumentPosition(atlas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([undefined, "Ops"])("reorders bots in the icon rail within their section (%s)", async (section) => {
    prefs.setSidebarDensity("icons");
    state.sections = section ? [section] : [];
    state.bots = state.bots.map((entry) => ({ ...entry, section }));
    await draw();
    const transfer = new DataTransfer();
    await act(async () => {
      drag(row("iris"), "dragstart", transfer);
      drag(row("atlas"), "dragover", transfer);
      drag(row("atlas"), "drop", transfer);
      drag(row("iris"), "dragend", transfer);
    });
    expect(row("iris").compareDocumentPosition(row("atlas")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => {
      drag(row("atlas"), "dragstart", transfer);
      drag(row("iris"), "dragover", transfer, 1);
      drag(row("iris"), "drop", transfer, 1);
      drag(row("atlas"), "dragend", transfer);
    });
    expect(row("atlas").compareDocumentPosition(row("lina")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dispatched).toEqual([]);
  });

  it("moves sidebar sections using the Sagax drag format", async () => {
    prefs.setSidebarDensity("comfortable");
    state.sections = ["Design", "Ops"];
    state.bots = state.bots.map((entry) => ({ ...entry, section: entry.id === "iris" ? "Ops" : "Design" }));
    await draw();
    const ops = section("section:Ops");
    const design = section("section:Design");
    expect(design.compareDocumentPosition(ops) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const transfer = new DataTransfer();
    const header = ops.querySelector<HTMLElement>("[draggable=true]")!;
    await act(async () => { drag(header, "dragstart", transfer); });
    expect(transfer.getData("application/x-sagax-sidebar-section")).toBe("section:Ops");
    const getData = vi.spyOn(transfer, "getData");
    transfer.clearData("text/plain");
    await act(async () => {
      drag(design, "dragover", transfer, -1);
      drag(design, "drop", transfer, -1);
    });
    expect(getData).toHaveBeenCalledWith("application/x-sagax-sidebar-section");
    expect(ops.compareDocumentPosition(design) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    { density: "comfortable", target: "builtin:people" },
    { density: "icons", target: "section:Ops" },
  ] as const)("cancels the browser drop on $target in $density mode", async ({ density, target }) => {
    prefs.setSidebarDensity(density);
    state.sections = ["Ops"];
    state.bots = state.bots.map((entry) => entry.id === "iris" ? { ...entry, section: "Ops" } : entry);
    state.groups = [{
      id: "ada", threadId: "t-ada", name: "Ada", memberIds: [], humanIds: ["pr_me", "pr_ada"],
      peopleDm: true, defaultResponder: { kind: "everyone" }, bulletin: "", unread: false,
      createdAt: 1, messages: [],
    }];
    await draw();

    const transfer = new DataTransfer();
    await act(async () => {
      drag(row("atlas"), "dragstart", transfer);
      expect(drag(section(target), "drop", transfer).defaultPrevented).toBe(true);
      drag(row("atlas"), "dragend", transfer);
    });
    expect(dispatched).toEqual([]);
  });

  it("draws the Primary Bot as a regular row when that style is chosen (#4853)", async () => {
    localStorage.setItem("sagax.primaryBotStyle.v1", "row");
    state.bots = [bot("nova", "Nova", "Desk"), bot("atlas", "Atlas", "Service desk")];
    (state.bots[0] as { chiefOfStaff?: boolean }).chiefOfStaff = true;
    prefs.setSidebarDensity("comfortable");
    await draw();
    const primary = container.querySelector("[data-primary-row] [data-sidebar-bot-row='nova']");
    expect(primary).not.toBeNull();
    expect(primary!.textContent).toContain("Nova");
    expect(container.querySelector("[data-sidebar-tile-labels]")).toBeNull();
  });

  it("keeps a rail the person chose, with its own way back to the full sidebar", async () => {
    prefs.setSidebarDensity("icons");
    await draw();
    expect(aside().getAttribute("data-sidebar-layout")).toBe("own");
    expect(aside().getAttribute("data-sidebar-density")).toBe("icons");
    expect(container.querySelector("[data-sidebar-compact-toggle]")).not.toBeNull();
    expect(separator()).not.toBeNull();
  });
});

describe("the sidebar at 700 px (the automatic rail)", () => {
  it("draws the icons rail in the flow without touching the saved density", async () => {
    prefs.setSidebarDensity("comfortable");
    await draw();
    await resize(700);
    expect(aside().getAttribute("data-sidebar-layout")).toBe("auto-rail");
    expect(aside().getAttribute("data-sidebar-density")).toBe("icons");
    expect(aside().style.width).toBe(`${prefs.SIDEBAR_RAIL_WIDTH}px`);
    // the drawer classes only apply below the drawer boundary: the rail stays in the flow
    expect(classes(aside()).filter((name) => /absolute|translate/.test(name)).every((name) => name.startsWith("max-drawer:"))).toBe(true);
    expect(savedDensity()).toBe("comfortable");
    // the window decides here: no edge to drag, no "full sidebar" toggle
    expect(separator()).toBeNull();
    expect(container.querySelector("[data-sidebar-compact-toggle]")).toBeNull();
  });

  it("keeps every bot reachable: name as accessible name and tooltip, in the tab order", async () => {
    await draw();
    await resize(700);
    const atlas = row("atlas");
    expect(atlas.getAttribute("aria-label")).toBe("Atlas");
    expect(atlas.getAttribute("tabindex")).toBe("0");
    expect(atlas.parentElement?.getAttribute("title")).toBe("Atlas\nService desk");
    expect(classes(atlas.querySelector("[data-sidebar-row-name]"))).toContain("hidden");
    // the mascot stays one assembled avatar in the rail
    expect(atlas.querySelectorAll("[data-sidebar-row-avatar]")).toHaveLength(1);
    // M-20261130-140: search leaves the rail; bare New keeps its name
    expect(container.querySelector("[data-sidebar-search]")).toBeNull();
    expect(container.querySelector("[data-sidebar-new]")?.getAttribute("aria-label")).toBe("New");
    expect(container.querySelector("[data-sidebar-new]")?.hasAttribute("data-sidebar-rail-bare")).toBe(true);
  });

  it("keeps the foot's avatar menu and bare apps grid, named and focusable", async () => {
    await draw();
    await resize(700);
    const account = container.querySelector<HTMLButtonElement>('[data-sidebar-account-rail] button[aria-haspopup="menu"]');
    expect(account).not.toBeNull();
    expect(account!.getAttribute("aria-label")).toBe("Sample Person");
    expect(account!.querySelector("[title]")?.getAttribute("title")).toBe("Sample Person");
    const apps = container.querySelector<HTMLButtonElement>("[data-sidebar-rail-foot] [data-sidebar-connect-apps]");
    expect(apps).not.toBeNull();
    expect(apps!.getAttribute("aria-label")).toBe("Connections");
    expect(apps!.querySelector("[data-apps-grid-icon]")).not.toBeNull();
    expect(apps!.hasAttribute("data-sidebar-rail-bare")).toBe(true);
    expect(classes(apps)).toEqual(expect.arrayContaining(["size-9"]));
    expect(classes(apps)).not.toContain("rounded-full");
    // the apps grid comes before the avatar, like the wide row's pair
    expect(apps!.compareDocumentPosition(account!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    apps!.focus();
    expect(document.activeElement).toBe(apps);
    await act(async () => { apps!.click(); });
    expect(dispatched).toContainEqual({ type: "togglePlugins", open: true });
    await act(async () => { account!.click(); });
    expect(container.querySelector('[role="menu"]')).not.toBeNull();
  });

  it("leaves the saved density alone on ⌘B, and widening restores it", async () => {
    prefs.setSidebarDensity("compact");
    await draw();
    await resize(700);
    expect(aside().getAttribute("data-sidebar-density")).toBe("icons");
    await act(async () => { prefs.toggleSidebarCollapsed(); });
    expect(savedDensity()).toBe("compact");
    await resize(1338);
    expect(aside().getAttribute("data-sidebar-layout")).toBe("own");
    expect(aside().getAttribute("data-sidebar-density")).toBe("compact");
    expect(separator()).not.toBeNull();
    // and ⌘B works again once wide
    await act(async () => { prefs.toggleSidebarCollapsed(); });
    expect(savedDensity()).toBe("icons");
  });
});

describe("the sidebar at 390 px (a phone)", () => {
  it.each(["Enter", " "])("closes the drawer when %j opens a bot conversation", async (key) => {
    viewport.width = 390;
    await draw();
    await act(async () => { drawerButton().click(); });
    expect(drawerButton().getAttribute("aria-expanded")).toBe("true");
    row("iris").focus();
    await act(async () => {
      row("iris").dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
    state = dispatched.reduce(reducer, state);
    await draw();
    expect(state.selectedId).toBe("iris");
    expect(drawerButton().getAttribute("aria-expanded")).toBe("false");
  });

  it("gives the menu button its own round ground, like the banner's round buttons (#10001)", async () => {
    viewport.width = 390;
    await draw();
    // On a banner page the button sits over the banner's colour, so its stroke alone
    // takes whatever contrast the banner gives; the round ground keeps it readable.
    expect(classes(drawerButton())).toEqual(expect.arrayContaining(["rounded-full", "bg-circle", "text-circle-glyph"]));
  });

  it("is a drawer: menu button, scrim, Escape closes it and gives focus back", async () => {
    prefs.setSidebarDensity("comfortable");
    viewport.width = 390;
    await draw();
    expect(aside().getAttribute("data-sidebar-layout")).toBe("drawer");
    // the person's own density inside the drawer, not the rail
    expect(aside().getAttribute("data-sidebar-density")).toBe("comfortable");
    expect(classes(aside())).toEqual(expect.arrayContaining(["max-drawer:absolute", "max-drawer:-translate-x-full"]));
    expect(drawerButton().getAttribute("aria-expanded")).toBe("false");
    drawerButton().focus();
    await act(async () => { drawerButton().click(); });
    expect(drawerButton().getAttribute("aria-expanded")).toBe("true");
    expect(classes(aside())).toContain("max-drawer:translate-x-0");
    expect(container.querySelector("[data-drawer-scrim]")).not.toBeNull();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(drawerButton().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(drawerButton());
  });

  it("closes an open drawer when the window widens to the rail", async () => {
    viewport.width = 390;
    await draw();
    await act(async () => { drawerButton().click(); });
    expect(container.querySelector("[data-drawer-state]")?.getAttribute("data-drawer-state")).toBe("open");
    await resize(700);
    expect(container.querySelector("[data-drawer-state]")?.getAttribute("data-drawer-state")).toBe("closed");
    expect(aside().getAttribute("data-sidebar-layout")).toBe("auto-rail");
    expect(container.querySelector("[data-drawer-scrim]")).toBeNull();
  });
});

it("returns to the same sidebar and marks a reply only on its pin until opened", async () => {
  const { focusPins } = await import("@/lib/focus-pins");
  state.bots[0]!.chiefOfStaff = true;
  const other = state.bots[1]!;
  other.tasks![0]!.pinned = true;
  await draw();
  const original = aside();
  const density = savedDensity();
  await act(async () => focusPins.set("on"));
  // the row wears what the focus CSS reads, so the rail is never asked for with :has()
  const railMark = () => container.querySelector(".app-shell-row")!.hasAttribute("data-shell-focus-rail");
  expect(railMark()).toBe(true);
  const marked = () => container.querySelector("[data-pin-unread]")?.closest("[data-focus-pin]")?.getAttribute("data-focus-pin");
  expect(marked()).toBeUndefined();
  state = { ...state, bots: state.bots.map(b => b !== other ? b : { ...b, tasks: b.tasks!.map(task => ({ ...task, unread: true })) }) };
  await draw();
  expect(marked()).toBe("t-iris");
  expect(container.querySelector('[data-focus-pin="home"]')).toBeTruthy();
  const pin = container.querySelector<HTMLButtonElement>('[data-focus-pin="t-iris"]')!;
  await act(async () => pin.click());
  const jump = dispatched.at(-1)!;
  expect(jump).toMatchObject({ type: "select", id: "iris" });
  state = reducer(state, jump);
  await draw();
  expect(marked()).toBeUndefined();
  await act(async () => container.querySelector<HTMLButtonElement>("[data-pin-toggle]")!.click());
  expect(container.querySelector("[data-focus-rail]")).toBeNull();
  expect(railMark()).toBe(false);
  expect(aside()).toBe(original);
  expect(savedDensity()).toBe(density);
});
