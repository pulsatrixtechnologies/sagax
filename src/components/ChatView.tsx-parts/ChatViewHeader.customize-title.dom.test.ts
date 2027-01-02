// @vitest-environment happy-dom
// The header in the Customize mode: the title and the controls are drawn as in
// the chat (#9989, #11443), and set from the one bar beside what is touched.
import { barButton, press, touch } from "../ui-customize/customize-driver.fixture";
import { act, createElement, type Dispatch } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { BotEditorStore, initialState, type Action, type Bot } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));

const { ChatViewHeader } = await import("./ChatViewHeader");
const { ConfirmProvider } = await import("../ConfirmProvider");
const { UiCustomizeProvider, useUiCustomize } = await import("../ui-customize/UiCustomizeMode");
const { UiCustomizeChrome } = await import("../ui-customize/UiCustomizeChrome");
type UiCustomizeApi = import("../ui-customize/UiCustomizeMode").UiCustomizeApi;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = {
  id: "nova", threadId: "nova-main", name: "Nova", title: "Desk", description: "",
  notifications: true, color: "violet", unread: false, messages: [],
  modelSelection: { instanceId: "gallery", model: "m" },
} as unknown as Bot;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let api: UiCustomizeApi | null = null;
function Probe() {
  api = useUiCustomize();
  return null;
}

async function renderCustomizing() {
  const dispatch = (() => {}) as Dispatch<Action>;
  const store = { state: { ...initialState, connected: true, selectedId: bot.id, bots: [bot] }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const title = createElement("span", null, bot.name);
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  await act(async () => {
    root!.render(createElement(ConfirmProvider, null,
      createElement(UiCustomizeProvider, null, createElement(UiCustomizeChrome),
        createElement(Probe),
        createElement(BotEditorStore, {
          value: store as never,
          children: createElement(ChatViewHeader, {
            bot, state: { config: null, inspectorOpen: false }, dispatch, botPill: title, chatHeader: title,
            headerDragProps: {}, headerNoDragStyle: {}, controlsShiftStyle: undefined, macInset: false, browser: false,
            panelOpen: false, pillPanelOpen: false, onTogglePanel: () => {}, showInspector: false, advanced: false,
            remoteClient: false, showThreads: false, confidential: false, messages: [], dataItem: null, place: "off", liveTools: new Set<string>(),
          }),
        }),
      ),
    ));
  });
  await act(async () => { api?.begin(); });
}

const titlePill = () => host!.querySelector<HTMLElement>('[data-ui-movable="title"]')!;

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  api = null;
  vi.restoreAllMocks();
});

it("sets the title from the bar beside it: it hides, and has no move to offer", async () => {
  setLocale("en");
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  await renderCustomizing();
  touch("title");
  expect(barButton("grip")).toBeNull();
  press("title", "eye");
  expect(titlePill()).toBeNull();
});

it("offers no live call when there is no call", async () => {
  await renderCustomizing();
  expect(titlePill()).toBeTruthy();
  expect(host!.querySelector('[data-ui-movable="liveCall"][data-ui-edit]')).toBeNull();
});

it("only offers task controls when the header picker is drawn", async () => {
  const sidebar = await import("@/lib/sidebar-preferences");
  const threads = await import("@/lib/thread-preferences");
  vi.spyOn(sidebar, "useSidebarViewport").mockReturnValue("wide");
  const mode = vi.spyOn(threads, "useThreadsMode").mockReturnValue("sidebar");
  await renderCustomizing();
  const tasks = () => host!.querySelector('[data-ui-movable="tasks"]');
  expect.soft(tasks()?.hasAttribute("data-ui-edit") ?? false).toBe(false);
  mode.mockReturnValue("header");
  await renderCustomizing();
  expect(tasks()?.querySelector("button[aria-expanded]")).toBeTruthy();
  touch("tasks");
  expect(barButton("grip")).toBeTruthy();
  expect(barButton("eye")).toBeTruthy();
});
