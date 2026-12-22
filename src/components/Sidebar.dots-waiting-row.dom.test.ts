// @vitest-environment happy-dom
// #8493: a row in the Dots list whose bot is already the one on screen and
// waits on the person opens its card on a row click, in every density, the
// way the row of a bot elsewhere does (openNotificationTarget, #2909).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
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
setLocale("en");

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false, section: "Ops",
  modelSelection: { instanceId: "test", model: "m" },
  messages: [{ id: `m-${id}`, role: "bot", kind: "text", text: `Last words of ${name}.`, at: 1 }],
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: 1 }],
  ...extra,
} as Bot);

let state: AppState;
let root: Root;
let host: HTMLDivElement;
const sidebar = createElement(AppSidebar, { drawerOpen: false, onDrawerOpenChange: () => {}, composeOpen: false, onCompose: () => {} });
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function dispatch(action: Action) {
  actions.push(action);
  try { state = reducer(state, action); } catch { /* ignore */ }
}
const actions: Action[] = [];
async function draw(density: "tight" | "comfortable") {
  await act(async () => { setSidebarDensity(density); });
  const value = { state, dispatch, ...commands };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: sidebar })); });
}

const row = (id: string) => host.querySelector<HTMLElement>(`[data-sidebar-bot-row="${id}"][role="button"]`)!;
async function click(target: Element) {
  await act(async () => { target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })); });
  await act(async () => { /* settle */ });
}

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  try { localStorage.clear(); } catch { /* none */ }
  interfaceLayoutChoice.set("dots");
  chooseThreadsView("hidden");
  actions.length = 0;
  state = {
    ...initialState, hydrated: true, selectedId: "atlas", activeView: "chat",
    bots: [
      bot("atlas", "Atlas", { title: "Service desk" }),
      bot("pixel", "Pixel", { title: "Calendar", busy: true, activity: "waiting-on-you", waitingOn: { threadId: "t-pixel", messageId: "m-pixel", text: "approve the entry?" } as Bot["waitingOn"] }),
    ],
    groups: [], sections: ["Ops"],
  } as AppState;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  await act(async () => { setSidebarDensity("comfortable"); chooseThreadsView("header"); chooseThreadsView("hidden"); });
  vi.unstubAllGlobals();
});

describe("#8493", () => {
  const waiting = bot("atlas", "Atlas", { title: "Service desk", busy: true, activity: "waiting-on-you", waitingOn: { threadId: "t-atlas", messageId: "m-atlas", text: "approve the entry?" } as Bot["waitingOn"] });
  for (const density of ["tight", "comfortable"] as const) {
    it(`dots ${density}: a waiting bot already on screen: its row opens its card`, async () => {
      state = { ...state, selectedId: "atlas", bots: [waiting, bot("pixel", "Pixel", { title: "Calendar" })] } as AppState;
      await draw(density);
      // with the bot's work drawn, its row waits in the folded roster, which says someone waits
      const roster = host.querySelector<HTMLElement>("[data-dots-roster] [data-sidebar-section-header]")!;
      expect(roster.textContent).toContain("waiting");
      await click(roster);
      await click(row("atlas"));
      expect(actions.some((action) => action.type === "focusMessage" && action.messageId === "m-atlas")).toBe(true);
    });
  }
  it("sagax: the same row behaves the same", async () => {
    interfaceLayoutChoice.set("sagax");
    state = { ...state, selectedId: "atlas", bots: [waiting, bot("pixel", "Pixel", { title: "Calendar" })] } as AppState;
    await draw("tight");
    await click(row("atlas"));
    expect(actions.some((action) => action.type === "focusMessage" && action.messageId === "m-atlas")).toBe(true);
  });
});