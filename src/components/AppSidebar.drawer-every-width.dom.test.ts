// @vitest-environment happy-dom
// Interface layouts, lot D4a (M-20261217-036, #8348): the `drawer` left column. A
// layout that keeps the bot list in a drawer at every width (the rounds top's
// menu opens it, the other bots and the rooms play Duet's channels) draws the
// real Sidebar the phone drawer draws: out of the flow, slid away until it is
// opened, a scrim to close it, at 1338 px as at 390 px. Without the prop the
// window keeps today's sidebar by width (AppSidebar.layout.dom.test.ts).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState, Bot } from "@/state/store";
import { useBotListDrawer } from "@/hooks/use-bot-list-drawer";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const viewport = vi.hoisted(() => ({ width: 1338, lists: new Set<{ listeners: Set<() => void> }>() }));
function matchMedia(query: string) {
  const min = /min-width:\s*(\d+)px/.exec(query);
  const entry = { listeners: new Set<() => void>() };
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
const { BotEditorStore, initialState } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
setLocale("en");

const bot = (id: string, name: string): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" },
  messages: [{ id: `m-${id}`, role: "bot", kind: "text", text: "Synthetic reply.", at: 1 }],
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: 1 }],
} as Bot);

let state: AppState;
let root: Root;
let container: HTMLDivElement;
let everyWidth = true;
let openDrawer: (open: boolean) => void = () => {};

function Shell() {
  const { drawerOpen, setDrawerOpen } = useBotListDrawer({
    selectedId: state.selectedId,
    botThread: state.bots.find((entry) => entry.id === state.selectedId)?.threadId,
    view: state.activeView,
    pluginsOpen: state.pluginsOpen,
    settingsOpen: state.settingsOpen,
  });
  openDrawer = setDrawerOpen;
  return createElement("div", { "data-drawer-state": drawerOpen ? "open" : "closed" },
    createElement(AppSidebar, { drawerOpen, onDrawerOpenChange: setDrawerOpen, composeOpen: false, onCompose: () => {}, drawerAtEveryWidth: everyWidth }));
}

async function draw() {
  const value = { state, dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: createElement(Shell) })); });
}
async function resize(width: number) {
  viewport.width = width;
  await act(async () => { for (const list of viewport.lists) for (const listener of list.listeners) listener(); });
}

const drawer = () => container.querySelector<HTMLElement>("[data-drawer-every-width]");
const classes = (node: Element | null) => (node?.getAttribute("class") ?? "").split(/\s+/);
const drawerState = () => container.querySelector("[data-drawer-state]")!.getAttribute("data-drawer-state");

beforeAll(() => { vi.stubGlobal("matchMedia", matchMedia); });
afterAll(() => { vi.unstubAllGlobals(); });
beforeEach(() => {
  localStorage.clear();
  viewport.width = 1338;
  everyWidth = true;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  state = {
    ...initialState, connected: true, hydrated: true, selectedId: "atlas",
    config: { profile: { name: "Sample Person" } } as AppState["config"],
    bots: [bot("atlas", "Atlas"), bot("iris", "Iris")],
  } as AppState;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  localStorage.clear();
});

describe("the bot list as a drawer at every width (drawerAtEveryWidth)", () => {
  it("at 1338 px, holds the real sidebar out of the flow and slid away until it opens", async () => {
    await draw();
    const box = drawer()!;
    expect(box).not.toBeNull();
    expect(box.querySelector("aside[data-sidebar]")).not.toBeNull();
    expect(classes(box)).toEqual(expect.arrayContaining(["absolute", "inset-y-0", "left-0", "z-40", "-translate-x-full"]));
    // closed, nothing of it takes a Tab or a click
    expect(box.hasAttribute("inert")).toBe(true);
    // the rounds top holds the menu: no corner button of its own
    expect(container.querySelector("[data-drawer-button]")).toBeNull();
    expect(container.querySelector("[data-drawer-scrim]")).toBeNull();
  });

  it("opens over the conversation with a scrim at every width, and the scrim closes it", async () => {
    await draw();
    await act(async () => { openDrawer(true); });
    expect(drawerState()).toBe("open");
    expect(classes(drawer())).toContain("translate-x-0");
    expect(drawer()!.hasAttribute("inert")).toBe(false);
    const scrim = container.querySelector<HTMLElement>("[data-drawer-scrim]")!;
    expect(scrim).not.toBeNull();
    // today's scrim hides itself from 420 px up: this one does not
    expect(classes(scrim)).not.toContain("drawer:hidden");
    await act(async () => { scrim.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(drawerState()).toBe("closed");
  });

  it("stays open when the window widens past a phone (today's drawer closes there)", async () => {
    viewport.width = 390;
    await draw();
    await act(async () => { openDrawer(true); });
    await resize(1338);
    expect(drawerState()).toBe("open");
  });

  it("without the prop, today's sidebar: in the flow, the corner button for the phone, no drawer box", async () => {
    everyWidth = false;
    await draw();
    expect(drawer()).toBeNull();
    expect(container.querySelector("[data-drawer-button]")).not.toBeNull();
    await act(async () => { openDrawer(true); });
    await resize(390);
    await resize(1338);
    // today's rule: a drawer left open while the window widens closes
    expect(drawerState()).toBe("closed");
  });
});
