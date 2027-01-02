// @vitest-environment happy-dom
// In the grok layout a bot's row is the one thing to focus: its name is plain
// text, so a menu closed by Escape gives the focus back to the row and not to
// a box around the name. F2 and a double-click still rename. The other
// layouts keep the name as a button of its own.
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

const { AppSidebar } = await import("./AppSidebar");
const { BotEditorStore, initialState } = await import("@/state/store");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { setLocale } = await import("@/lib/i18n");
setLocale("en");

const bot = {
  id: "iris", threadId: "t-iris", name: "Iris", title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [], tasks: [{ threadId: "t-iris", title: "General", createdAt: 1 }],
} as unknown as Bot;
const state = { ...initialState, hydrated: true, selectedId: "iris", bots: [bot], groups: [] } as AppState;
const before = interfaceLayoutChoice.get();
let root: Root;
let host: HTMLDivElement;

async function draw(layout: "grok" | "sagax") {
  interfaceLayoutChoice.set(layout);
  const value = { state, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: createElement(AppSidebar, { drawerOpen: false, onDrawerOpenChange: () => {}, composeOpen: false, onCompose: () => {} }) })); });
}
const row = () => host.querySelector<HTMLElement>('[data-sidebar-bot-row="iris"]')!;
const nameButton = () => row().querySelector('[aria-label="Rename Iris"]');
const send = (target: Element, event: Event) => act(async () => { target.dispatchEvent(event); });

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  interfaceLayoutChoice.set(before);
  vi.unstubAllGlobals();
});

it("keeps the name out of the tab order and free of a tooltip, and renames on F2 and a double-click", async () => {
  await draw("grok");
  expect(nameButton()).toBeNull();
  expect(row().querySelector("[data-sidebar-bot-title] [tabindex], [data-sidebar-bot-title] [title]")).toBeNull();
  await send(row(), new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }));
  await send(row().querySelector("input")!, new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  expect(row().querySelector("input")).toBeNull();
  const name = [...row().querySelectorAll("[data-sidebar-bot-title] span")].find((el) => el.childElementCount === 0 && el.textContent === "Iris")!;
  await send(name, new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  expect(row().querySelector("input")).not.toBeNull();
});

it("changes nothing in the other layouts", async () => {
  await draw("sagax");
  expect(nameButton()?.getAttribute("tabindex")).toBe("0");
  await send(row(), new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }));
  expect(row().querySelector("input")).toBeNull();
});
