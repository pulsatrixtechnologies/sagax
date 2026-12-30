// @vitest-environment happy-dom
// #9989: in Customize mode the header's title pill (grip handle + Hide) drew
// over the controls at narrow widths: the pill refused to shrink below its
// full text, so the centered title covered the share chip and the panel
// button at 390 px and 900 px. The title's movable wrapper now takes min-w-0
// so the title truncates inside the room the controls leave. happy-dom has no
// layout; this covers the class the fix reads, like the reserve test does.
import { act, createElement, type Dispatch } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { BotEditorStore, initialState, type Action, type Bot } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));

const { ChatViewHeader } = await import("./ChatViewHeader");
const { ConfirmProvider } = await import("../ConfirmProvider");
const { UiCustomizeProvider, useUiCustomize } = await import("../ui-customize/UiCustomizeMode");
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
      createElement(UiCustomizeProvider, null,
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

describe("the customize-mode title keeps its own room (#9989)", () => {
  it("lets the title pill shrink so its label truncates beside the controls", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    await renderCustomizing();
    const pill = titlePill();
    expect(pill).toBeTruthy();
    expect(pill.classList.contains("min-w-0")).toBe(true);
  });

  it("keeps the Hide control at its size when the pill is squeezed", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    await renderCustomizing();
    // A squeezed pill compressed the Hide button below its 20px box, so the
    // title's words drew under it; the control keeps its size and the words
    // give way instead.
    const hide = titlePill().querySelector<HTMLElement>("[data-ui-movable-hide]");
    expect(hide).toBeTruthy();
    expect(hide!.classList.contains("shrink-0")).toBe(true);
  });
});

it("omits the live call handle and eye when there is no call", async () => {
  await renderCustomizing();
  expect(titlePill()).toBeTruthy();
  expect(host!.querySelector('[data-ui-movable="liveCall"]')).toBeNull();
});

it("only offers task controls when the header picker is drawn", async () => {
  const sidebar = await import("@/lib/sidebar-preferences");
  const threads = await import("@/lib/thread-preferences");
  vi.spyOn(sidebar, "useSidebarViewport").mockReturnValue("wide");
  const mode = vi.spyOn(threads, "useThreadsMode").mockReturnValue("sidebar");
  await renderCustomizing();
  const tasks = () => host!.querySelector('[data-ui-movable="tasks"]');
  expect.soft(tasks()).toBeNull();
  mode.mockReturnValue("header");
  await renderCustomizing();
  expect(tasks()?.querySelector("button[aria-expanded]")).toBeTruthy();
  expect(tasks()?.querySelector("[data-ui-movable-handle]")).toBeTruthy();
  expect(tasks()?.querySelector("[data-ui-movable-hide]")).toBeTruthy();
});
