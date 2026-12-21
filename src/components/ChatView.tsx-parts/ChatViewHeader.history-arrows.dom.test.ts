// @vitest-environment happy-dom
// #9513: the back/forward pair at the head of the header is a hideable
// component of the conversationHeader zone. Visible by default; hidden leaves
// no arrows and no empty slot; Customize mode wears the same eye as its
// neighbours and hiding it in the draft empties the header at once.
import { act, createElement, type Dispatch, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { setLocale } from "@/lib/i18n";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { BotEditorStore, initialState, type Action, type Bot } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));
// The pair draws on the desktop strip only; report the desktop there.
vi.mock("../DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("../DesktopCapabilities")>(),
  useDesktopStrip: () => true,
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
  return null as ReactNode;
}

async function render() {
  const dispatch = (() => {}) as Dispatch<Action>;
  const store = { state: { ...initialState, connected: true, selectedId: bot.id, bots: [bot] }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const title = createElement("span", null, bot.name);
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  await act(async () => {
    root!.render(createElement(BotEditorStore, {
      value: store as never,
      children: createElement(ConfirmProvider, null,
        createElement(UiCustomizeProvider, null,
          createElement(Probe, null),
          createElement(ChatViewHeader, {
            bot, state: { config: null, inspectorOpen: false }, dispatch, botPill: title, chatHeader: title,
            headerDragProps: {}, headerNoDragStyle: {}, controlsShiftStyle: undefined, macInset: false, browser: false,
            panelOpen: false, pillPanelOpen: false, onTogglePanel: () => {}, showInspector: false, advanced: false,
            remoteClient: false, showThreads: false, confidential: false, messages: [], dataItem: null, place: "off", liveTools: new Set<string>(),
          }),
        )),
    }));
  });
}

const back = () => host!.querySelector("[data-history-back]");
const forward = () => host!.querySelector("[data-history-forward]");
const pair = () => host!.querySelector('[data-ui-movable="historyArrows"]');
const eye = () => host!.querySelector<HTMLButtonElement>('[data-ui-movable-hide="historyArrows"]');

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  api = null;
  resetUiLayoutStoreForTests();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

describe("the header's back/forward pair (#9513)", () => {
  it("shows both arrows by default, tagged as a zone component", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    interfaceLayoutChoice.set("grok");
    await render();
    expect(back()).not.toBeNull();
    expect(forward()).not.toBeNull();
    expect(pair()).not.toBeNull();
    expect(eye()).toBeNull();
  });

  it("a saved layout that hides the pair draws no arrows and no empty slot", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    interfaceLayoutChoice.set("grok");
    const layout = defaultUiLayout();
    layout.zones.conversationHeader.hidden = ["historyArrows"];
    setUiLayout(layout);
    await render();
    expect(back()).toBeNull();
    expect(forward()).toBeNull();
    expect(pair()).toBeNull();
  });

  it("Customize mode wears the eye on the pair; hiding it empties the header", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    interfaceLayoutChoice.set("grok");
    await render();
    await act(async () => { api!.begin(null); });
    expect(eye()).not.toBeNull();
    await act(async () => { eye()!.click(); });
    expect(back()).toBeNull();
    expect(forward()).toBeNull();
  });
});