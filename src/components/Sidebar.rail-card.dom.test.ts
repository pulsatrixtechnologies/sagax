// @vitest-environment happy-dom
// The grok layout's rail of icons: a rest on a bot shows its name and its
// last message beside the rail. The other layouts keep the tooltip, and
// turning the tooltips off turns the card off too.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppState, Bot } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { BotListItem } = await import("./Sidebar");
const { railCardPlace } = await import("./Sidebar.tsx-parts/SidebarTightRow");
const { BotEditorStore, initialState } = await import("@/state/store");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { tooltips } = await import("@/lib/tooltip-preference");
const { setLocale } = await import("@/lib/i18n");
setLocale("en");

const bot = {
  id: "iris", threadId: "t-iris", name: "Iris", title: "Research", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, tasks: [{ threadId: "t-iris", title: "General", createdAt: 1 }],
  messages: [{ id: "m-1", role: "bot", kind: "text", text: "The summary is ready.", at: 1 }],
} as unknown as Bot;
const before = interfaceLayoutChoice.get();
let root: Root;
let host: HTMLDivElement;

async function rest(layout: "grok" | "sagax") {
  interfaceLayoutChoice.set(layout);
  const value = { state: { ...initialState, bots: [bot] } as AppState, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: createElement(BotListItem, { bot, density: "icons", onMenu: () => {} }) })); });
  const wrapper = host.querySelector("[data-sidebar-bot-row]")!.parentElement!;
  await act(async () => { wrapper.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" })); await vi.advanceTimersByTimeAsync(500); });
  return { title: wrapper.getAttribute("title"), card: document.querySelector("[data-sidebar-row-bubble]")?.textContent ?? null };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  tooltips.set("on");
  interfaceLayoutChoice.set(before);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("shows the name, the role and the last message, with no tooltip over it", async () => {
  expect(await rest("grok")).toEqual({ title: null, card: "Iris · ResearchThe summary is ready." });
});

it("shows no card with the tooltips off, nor in another layout", async () => {
  tooltips.set("off");
  expect((await rest("grok")).card).toBeNull();
  tooltips.set("on");
  expect(await rest("sagax")).toEqual({ title: "Iris\nResearch", card: null });
});

it("stays inside the window, beside the row", () => {
  expect(railCardPlace({ top: 200, bottom: 254 }, 88, { height: 700 })).toEqual({ left: 94, top: 197, side: "beside" });
  expect(railCardPlace({ top: 660, bottom: 714 }, 88, { height: 700 }).top).toBe(632);
});
