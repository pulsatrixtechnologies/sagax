// @vitest-environment happy-dom
// #8498: at narrow widths the centered conversation pill covered the right
// controls (the "Private" chip hid under it). The bar now carries the controls'
// measured width on --header-controls-reserve, and the centered title's
// max-width stops there. The geometry itself needs a real browser (happy-dom
// has no layout); this test covers the reserve the fix reads: measured from
// the controls' box, not published when there is no width, removed on unmount.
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
const { HEADER_CONTROLS_RESERVE_VAR } = await import("@/components/ChatHeaderBar");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = {
  id: "nova", threadId: "nova-main", name: "Nova", title: "Desk", description: "",
  notifications: true, color: "violet", unread: false, messages: [],
  modelSelection: { instanceId: "gallery", model: "m" },
} as unknown as Bot;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function render() {
  const dispatch = (() => {}) as Dispatch<Action>;
  const store = { state: { ...initialState, connected: true, selectedId: bot.id, bots: [bot] }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const title = createElement("span", null, bot.name);
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  await act(async () => {
    root!.render(createElement(BotEditorStore, {
      value: store as never,
      children: createElement(ChatViewHeader, {
        bot, state: { config: null, inspectorOpen: false }, dispatch, botPill: title, chatHeader: title,
        headerDragProps: {}, headerNoDragStyle: {}, controlsShiftStyle: undefined, macInset: false, browser: false,
        panelOpen: false, pillPanelOpen: false, onTogglePanel: () => {}, showInspector: false, advanced: false,
        remoteClient: false, showThreads: false, confidential: false, messages: [], dataItem: null, place: "off", liveTools: new Set<string>(),
      }),
    }));
  });
}

// happy-dom has no layout: give the bar a width and the controls a box.
function stubLayout(barWidth: number, controlsWidth: number) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(barWidth);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const width = this.hasAttribute("data-chathead-controls") ? controlsWidth : 0;
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
}

const bar = () => host!.querySelector<HTMLElement>("[data-chat-header-bar]")!;

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  vi.restoreAllMocks();
});

describe("the bar carries the right controls' measured reserve (#8498)", () => {
  it("publishes the controls' width on the header controls reserve", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    stubLayout(900, 200);
    await render();
    // The measured controls' box, read by the centered title's max-width.
    expect(bar().style.getPropertyValue(HEADER_CONTROLS_RESERVE_VAR)).toBe(`${200 + 28}px`);
  });

  it("does not reserve the controls twice when the pill joins the flex row", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    stubLayout(450, 180);
    await render();
    const center = bar().querySelector("[data-chat-header-center]");
    expect(center?.classList.contains("@max-[30rem]/chathead:[&_[data-bot-header-label]]:flex-1")).toBe(true);
    expect(center?.classList.contains("@max-[30rem]/chathead:static")).toBe(true);
    expect(center?.classList.contains("@max-[30rem]/chathead:[--header-controls-reserve:0px]")).toBe(true);
  });

  it("publishes no reserve when the controls have no box", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    stubLayout(900, 0);
    await render();
    expect(bar().style.getPropertyValue(HEADER_CONTROLS_RESERVE_VAR)).toBe("");
  });

  it("removes the reserve when the header unmounts", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    stubLayout(900, 200);
    await render();
    const element = bar();
    expect(element.style.getPropertyValue(HEADER_CONTROLS_RESERVE_VAR)).not.toBe("");
    act(() => { root!.unmount(); });
    root = null;
    expect(element.style.getPropertyValue(HEADER_CONTROLS_RESERVE_VAR)).toBe("");
  });
});