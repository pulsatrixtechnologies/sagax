// @vitest-environment happy-dom
// #8697: the shell's key listener, with the real store. Sagax's own layout
// keeps Cmd+Shift+[ and ] for the previous and next bot and gives Alt+Up/Down
// no app-wide job; the grok layout changes bot with Alt+Up/Down
// and Control+Tab, and no longer answers Cmd+Shift+[ and ].
import { act, createElement, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStoreDispatch } from "@/state/store-selector";
import { BotEditorStore, initialState, reducer, type AppState, type Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { isScreenPanelOpen, setScreenPanelOpen } from "@/lib/screen-panel";
import { OPEN_PALETTE_EVENT } from "@/lib/command-palette-open";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));

const { useShellNavigation } = await import("./useShellNavigation");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (id: string): Bot => ({
  id, threadId: `t-${id}`, name: id, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [],
} as Bot);

let root: Root;
let container: HTMLDivElement;
let state: AppState;
let dispatch2: (action: import("@/state/store").Action) => void;

function Shell() {
  dispatch2 = useStoreDispatch();
  const { composeOpen, composeGroup } = useShellNavigation();
  return composeOpen ? createElement("div", { "data-compose": composeGroup ? "group" : "chat" }) : null;
}

function Harness() {
  const [current, apply] = useReducer(reducer, { ...initialState, connected: true, hydrated: true, selectedId: "atlas", bots: [bot("atlas"), bot("nova"), bot("iris")] } as AppState);
  state = current;
  const value = { state: current, dispatch: apply, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  return createElement(BotEditorStore, { value: value as never, children: createElement(Shell) });
}

async function mount(layout: InterfaceLayoutId) {
  interfaceLayoutChoice.set(layout);
  await act(async () => { root.render(createElement(Harness)); });
}

async function press(key: string, mods: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
  await act(async () => { document.body.dispatchEvent(event); });
  return event.defaultPrevented;
}

beforeEach(() => {
  (window as unknown as { ogb?: unknown }).ogb = { platform: "darwin" };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  delete (window as unknown as { ogb?: unknown }).ogb;
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
});

describe.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "grok"))("the shell's keys in the %s layout", (layout) => {
  it("goes to the next and the previous bot with Cmd+Shift+] and Cmd+Shift+[, around the ends", async () => {
    await mount(layout);
    expect(await press("]", { metaKey: true, shiftKey: true })).toBe(true);
    expect(state.selectedId).toBe("nova");
    await press("[", { metaKey: true, shiftKey: true });
    await press("[", { metaKey: true, shiftKey: true });
    expect(state.selectedId).toBe("iris");
  });

  it("gives Alt+Up/Down, Control+Tab and the brackets no bot-switch job", async () => {
    await mount(layout);
    // the brackets walk the places visited and answer there (#9858); the
    // bot-switch chords stay quiet in this layout
    for (const [key, mods] of [["ArrowDown", { altKey: true }], ["ArrowUp", { altKey: true }], ["Tab", { ctrlKey: true }]] as const) {
      expect(await press(key, mods), key).toBe(false);
      expect(state.selectedId).toBe("atlas");
    }
  });
});

// #8800: the reference's second chords for the command menu (⌘⇧P) and a new
// chat (⌘⇧O) answer in the Dots layout alone, through the layout chords.
describe.each(INTERFACE_LAYOUT_IDS)("the reference's second chords in the shell's keys, %s layout", (layout) => {
  it("answers Cmd+Shift+P and Cmd+Shift+O only in the Dots layout", async () => {
    let paletteOpens = 0;
    const onOpen = () => { paletteOpens += 1; };
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    try {
      await mount(layout);
      expect(await press("P", { metaKey: true, shiftKey: true })).toBe(layout === "dots");
      expect(paletteOpens).toBe(layout === "dots" ? 1 : 0);
      expect(await press("O", { metaKey: true, shiftKey: true })).toBe(layout === "dots");
      expect(container.querySelector("[data-compose=chat]") !== null).toBe(layout === "dots");
    } finally {
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    }
  });
});

it("opens New chat and cycles both workspace arrangements in Dots", async () => {
  await mount("dots");
  expect(await press("n", { metaKey: true })).toBe(true);
  expect(container.querySelector("[data-compose=chat]")).not.toBeNull();
  await press("n", { metaKey: true });
  try {
    for (const open of [true, false]) {
      expect(await press("B", { metaKey: true, shiftKey: true })).toBe(true);
      expect(isScreenPanelOpen()).toBe(open);
    }
  } finally {
    setScreenPanelOpen(false);
  }
});

// #9858 (UPS-7-6): back and forward with Cmd/Ctrl+[ and ] follow every
// conversation and page visited, in the Sagax and Claude layouts too.
describe("back and forward with the brackets in every layout", () => {
  it("reopens a conversation opened after the one it goes back to", async () => {
    await mount("sagax");
    await act(async () => { dispatch2({ type: "select", id: "nova" }); });
    await act(async () => { dispatch2({ type: "select", id: "iris" }); });
    await act(async () => { expect(await press("[", { metaKey: true })).toBe(true); });
    expect(state.selectedId).toBe("nova");
    await act(async () => { await press("[", { metaKey: true }); });
    expect(state.selectedId).toBe("atlas");
    // forward once: the place the step undid, nova
    await act(async () => { expect(await press("]", { metaKey: true })).toBe(true); });
    expect(state.selectedId).toBe("nova");
    // forward again: the place visited after it, iris
    await act(async () => { expect(await press("]", { metaKey: true })).toBe(true); });
    expect(state.selectedId).toBe("iris");
    // the trail's end: nothing lies ahead, and the place stays
    await act(async () => { await press("]", { metaKey: true }); });
    expect(state.selectedId).toBe("iris");
  });

  it("leaves a window over the conversation alone", async () => {
    await mount("sagax");
    await act(async () => { dispatch2({ type: "toggleAppSettings", open: true }); });
    expect(await press("]", { metaKey: true })).toBe(false);
  });

  it("walks back and forward over pages as well", async () => {
    for (const layout of ["sagax", "claude", "dots"] as const) {
      await mount(layout);
      await act(async () => { dispatch2({ type: "select", id: "nova" }); });
      await act(async () => { dispatch2({ type: "showPublishedPages" }); });
      expect(state.activeView).toBe("pages");
      await act(async () => { await press("[", { metaKey: true }); });
      expect(state.activeView).toBe("chat");
      expect(state.selectedId).toBe("nova");
      // forward once: the page the person was on
      await act(async () => { expect(await press("]", { metaKey: true })).toBe(true); });
      expect(state.activeView).toBe("pages");
      // the trail's end: nothing lies ahead, and the place stays
      await act(async () => { await press("]", { metaKey: true }); });
      expect(state.activeView).toBe("pages");
    }
  });
});

describe("the shell's keys in the grok layout", () => {
  it("goes to the next and the previous bot with Alt+Down and Alt+Up, around the ends", async () => {
    await mount("grok");
    expect(await press("ArrowDown", { altKey: true })).toBe(true);
    expect(state.selectedId).toBe("nova");
    await press("ArrowUp", { altKey: true });
    await press("ArrowUp", { altKey: true });
    expect(state.selectedId).toBe("iris");
  });

  it("cycles with Control+Tab and Control+Shift+Tab, then walks back with Cmd+[", async () => {
    await mount("grok");
    await press("Tab", { ctrlKey: true });
    await press("Tab", { ctrlKey: true });
    expect(state.selectedId).toBe("iris");
    await press("Tab", { ctrlKey: true, shiftKey: true });
    expect(state.selectedId).toBe("nova");
    await press("[", { metaKey: true, code: "BracketLeft" });
    expect(state.selectedId).toBe("iris");
    await press("]", { metaKey: true, code: "BracketRight" });
    expect(state.selectedId).toBe("nova");
  });

  it("no longer answers Cmd+Shift+[ and ]", async () => {
    await mount("grok");
    expect(await press("]", { metaKey: true, shiftKey: true })).toBe(false);
    expect(await press("[", { metaKey: true, shiftKey: true })).toBe(false);
    expect(state.selectedId).toBe("atlas");
  });
});
