// @vitest-environment happy-dom
// #8697: in the grok layout the app-wide chords are the ones
// that app publishes: Alt+Up/Down and Control+Tab change bot, Cmd/Ctrl+[ and ]
// walk the visit history, Cmd+Shift+I, Cmd+Option+B or Ctrl+Alt+B toggle the
// bot panel, Cmd/Ctrl+Enter sends from anywhere, Cmd/Ctrl+Shift+M or W opens
// Connections, Cmd/Ctrl+Comma opens Settings. In every other layout the
// handler answers none of them, key by key, and nothing moves.
import { act, createElement, useEffect, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { useLayoutChords } from "./useLayoutChords";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (id: string): Bot => ({
  id, threadId: `t-${id}`, name: id, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [],
} as Bot);

let root: Root;
let container: HTMLDivElement;
let state: AppState;
let dispatch: (action: Action) => void;
let answers: boolean[];
const stepBot = vi.fn((_delta: -1 | 1) => true);
const setDrawerOpen = vi.fn();
const sent = vi.fn();

function Harness() {
  const [current, apply] = useReducer(reducer, { ...initialState, connected: true, hydrated: true, selectedId: "atlas", bots: [bot("atlas"), bot("nova"), bot("iris")] } as AppState);
  state = current;
  dispatch = apply;
  const value = { state: current, dispatch: apply, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  return createElement(BotEditorStore, { value: value as never, children: createElement(Listener) });
}

function Listener() {
  const layoutChord = useLayoutChords({ stepBot, setDrawerOpen });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { answers.push(layoutChord(event)); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layoutChord]);
  return createElement("div", { "data-tour": "composer" },
    createElement("textarea"),
    createElement("button", { type: "button", "data-composer-send": "", onClick: sent }));
}

async function mount(layout: InterfaceLayoutId, platform: "darwin" | "win32" = "darwin") {
  interfaceLayoutChoice.set(layout);
  (window as unknown as { ogb?: unknown }).ogb = { platform };
  await act(async () => { root.render(createElement(Harness)); });
}

/** Press a key on the window; says whether the handler took it and whether it stopped the browser's own. */
async function press(key: string, mods: KeyboardEventInit = {}, target: EventTarget = document.body) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
  answers = [];
  await act(async () => { target.dispatchEvent(event); });
  return { taken: answers[0], prevented: event.defaultPrevented };
}
const open = async (id: string) => act(async () => { dispatch({ type: "select", id }); });

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  answers = [];
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  document.querySelectorAll("[role=dialog]").forEach((node) => node.remove());
  delete (window as unknown as { ogb?: unknown }).ogb;
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
  vi.clearAllMocks();
});

it("shares the Places arrows with the history of conversations and pages", async () => {
  const availability = vi.fn();
  const update = (event: Event) => availability((event as CustomEvent).detail);
  window.addEventListener("conversation-history", update);
  try {
    await mount("claude");
    await act(async () => { dispatch({ type: "showProjects" }); });
    expect(availability).toHaveBeenLastCalledWith({ back: true, forward: false });
    await act(async () => { window.dispatchEvent(new Event("conversation-back")); });
    expect(state.activeView).toBe("chat");
    expect(state.selectedId).toBe("atlas");
    expect(availability).toHaveBeenLastCalledWith({ back: false, forward: true });
    await act(async () => { window.dispatchEvent(new Event("conversation-forward")); });
    expect(state.activeView).toBe("projects");
    expect(availability).toHaveBeenLastCalledWith({ back: true, forward: false });
  } finally {
    window.removeEventListener("conversation-history", update);
  }
});

describe("the grok layout's chords", () => {
  it("changes bot with Alt+Up and Alt+Down, even from the message box", async () => {
    await mount("grok");
    expect(await press("ArrowUp", { altKey: true })).toEqual({ taken: true, prevented: true });
    expect(stepBot).toHaveBeenLastCalledWith(-1);
    expect(await press("ArrowDown", { altKey: true }, container.querySelector("textarea")!)).toEqual({ taken: true, prevented: true });
    expect(stepBot).toHaveBeenLastCalledWith(1);
  });

  it.each(["darwin", "win32"] as const)("cycles bots with Control+Tab and Control+Shift+Tab (%s)", async (platform) => {
    await mount("grok", platform);
    expect(await press("Tab", { ctrlKey: true })).toEqual({ taken: true, prevented: true });
    expect(stepBot).toHaveBeenLastCalledWith(1);
    await press("Tab", { ctrlKey: true, shiftKey: true });
    expect(stepBot).toHaveBeenLastCalledWith(-1);
  });

  it("goes back and forward through the conversations visited with Cmd+[ and Cmd+]", async () => {
    await mount("grok");
    await open("nova");
    await open("iris");
    expect(await press("[", { metaKey: true, code: "BracketLeft" })).toEqual({ taken: true, prevented: true });
    expect(state.selectedId).toBe("nova");
    await press("[", { metaKey: true, code: "BracketLeft" });
    expect(state.selectedId).toBe("atlas");
    // nothing before the first one: the key is still this list's
    expect(await press("[", { metaKey: true, code: "BracketLeft" })).toEqual({ taken: true, prevented: true });
    expect(state.selectedId).toBe("atlas");
    await press("]", { metaKey: true, code: "BracketRight" });
    expect(state.selectedId).toBe("nova");
    // opening another conversation drops what was ahead
    await open("atlas");
    await press("]", { metaKey: true, code: "BracketRight" });
    expect(state.selectedId).toBe("atlas");
    await press("[", { metaKey: true, code: "BracketLeft" });
    expect(state.selectedId).toBe("nova");
  });

  it("shares the conversation history between the desktop arrows and shortcuts", async () => {
    const availability = vi.fn();
    const update = (event: Event) => availability((event as CustomEvent).detail);
    window.addEventListener("conversation-history", update);
    await mount("grok");
    expect(availability).toHaveBeenLastCalledWith({ back: false, forward: false });
    await open("nova");
    expect(availability).toHaveBeenLastCalledWith({ back: true, forward: false });
    await act(async () => { window.dispatchEvent(new Event("conversation-back")); });
    expect(availability).toHaveBeenLastCalledWith({ back: false, forward: true });
    window.removeEventListener("conversation-history", update);
    expect(state.selectedId).toBe("atlas");
    await press("]", { metaKey: true, code: "BracketRight" });
    expect(state.selectedId).toBe("nova");
    await press("[", { metaKey: true, code: "BracketLeft" });
    await act(async () => { window.dispatchEvent(new Event("conversation-forward")); });
    expect(state.selectedId).toBe("nova");
  });

  it("goes back with Ctrl+[ off macOS, and leaves the key to a window with pages", async () => {
    await mount("grok", "win32");
    await open("nova");
    await act(async () => { dispatch({ type: "togglePlugins", open: true }); });
    // it has no step of its own here: consumed all the same (#10559)
    expect(await press("[", { ctrlKey: true, code: "BracketLeft" })).toEqual({ taken: false, prevented: true });
    expect(state.selectedId).toBe("nova");
    await act(async () => { dispatch({ type: "togglePlugins", open: false }); });
    expect((await press("[", { ctrlKey: true, code: "BracketLeft" })).taken).toBe(true);
    expect(state.selectedId).toBe("atlas");
  });

  it("toggles the bot panel with Cmd+Shift+I and Cmd+Option+B on macOS", async () => {
    await mount("grok");
    expect(await press("I", { metaKey: true, shiftKey: true, code: "KeyI" })).toEqual({ taken: true, prevented: true });
    expect(state.settingsOpen).toBe(true);
    await press("∫", { metaKey: true, altKey: true, code: "KeyB" });
    expect(state.settingsOpen).toBe(false);
  });

  it("toggles the bot panel with Ctrl+Alt+B off macOS", async () => {
    await mount("grok", "win32");
    expect(await press("b", { ctrlKey: true, altKey: true, code: "KeyB" })).toEqual({ taken: true, prevented: true });
    expect(state.settingsOpen).toBe(true);
    expect((await press("I", { ctrlKey: true, shiftKey: true, code: "KeyI" })).taken).toBe(false);
    expect(state.settingsOpen).toBe(true);
  });

  it("sends the message box's draft with Cmd+Enter from anywhere", async () => {
    await mount("grok");
    expect(await press("Enter", { metaKey: true })).toEqual({ taken: true, prevented: true });
    expect(sent).toHaveBeenCalledTimes(1);
    // nothing to send: no click, and the key is not stopped
    container.querySelector<HTMLButtonElement>("[data-composer-send]")!.disabled = true;
    expect(await press("Enter", { metaKey: true })).toEqual({ taken: true, prevented: false });
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("leaves Ctrl+Enter to a window open over the conversation", async () => {
    await mount("grok", "win32");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    expect(await press("Enter", { ctrlKey: true })).toEqual({ taken: false, prevented: false });
    expect(sent).not.toHaveBeenCalled();
    dialog.remove();
    await press("Enter", { ctrlKey: true });
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it.each([["darwin", "metaKey"], ["win32", "ctrlKey"]] as const)("opens Connections with Shift+M or Shift+W (%s)", async (platform, mod) => {
    await mount("grok", platform);
    expect(await press("M", { [mod]: true, shiftKey: true, code: "KeyM" })).toEqual({ taken: true, prevented: true });
    expect(state.pluginsOpen).toBe(true);
    await press("W", { [mod]: true, shiftKey: true, code: "KeyW" });
    expect(state.pluginsOpen).toBe(false);
    // a held key answers once
    await press("M", { [mod]: true, shiftKey: true, code: "KeyM", repeat: true });
    expect(state.pluginsOpen).toBe(false);
  });

  it("opens Settings with Ctrl+Comma where no desktop menu holds the chord", async () => {
    await mount("grok", "win32");
    expect(await press(",", { ctrlKey: true })).toEqual({ taken: true, prevented: true });
    expect(state.appSettingsOpen).toBe(true);
  });

  it("leaves Cmd/Ctrl+Comma to the desktop app's menu, which holds it on every platform", async () => {
    await mount("grok", "win32");
    (window as unknown as { ogb: Record<string, unknown> }).ogb.onOpenAppSettings = () => () => {};
    expect(await press(",", { ctrlKey: true })).toEqual({ taken: false, prevented: false });
    expect(state.appSettingsOpen).toBe(false);
  });

  it("does not answer Sagax's own Cmd+Shift+[ and ], which the list does not have", async () => {
    await mount("grok");
    expect(await press("]", { metaKey: true, shiftKey: true })).toEqual({ taken: true, prevented: false });
    expect(await press("[", { metaKey: true, shiftKey: true })).toEqual({ taken: true, prevented: false });
    expect(stepBot).not.toHaveBeenCalled();
    expect(state.selectedId).toBe("atlas");
  });
});

// each chord the grok layout binds, pressed in every other layout
const CHORDS: [string, string, KeyboardEventInit][] = [
  ["Alt+Up", "ArrowUp", { altKey: true }],
  ["Alt+Down", "ArrowDown", { altKey: true }],
  ["Control+Tab", "Tab", { ctrlKey: true }],
  ["Control+Shift+Tab", "Tab", { ctrlKey: true, shiftKey: true }],
  ["Cmd+[", "[", { metaKey: true, code: "BracketLeft" }],
  ["Cmd+]", "]", { metaKey: true, code: "BracketRight" }],
  ["Cmd+Shift+I", "I", { metaKey: true, shiftKey: true, code: "KeyI" }],
  ["Cmd+Option+B", "∫", { metaKey: true, altKey: true, code: "KeyB" }],
  ["Ctrl+Alt+B", "b", { ctrlKey: true, altKey: true, code: "KeyB" }],
  ["Cmd+Enter", "Enter", { metaKey: true }],
  ["Cmd+Shift+M", "M", { metaKey: true, shiftKey: true, code: "KeyM" }],
  ["Cmd+Shift+W", "W", { metaKey: true, shiftKey: true, code: "KeyW" }],
  ["Cmd+Comma", ",", { metaKey: true }],
  ["Ctrl+Comma", ",", { ctrlKey: true }],
  ["Cmd+Shift+]", "]", { metaKey: true, shiftKey: true }],
];

// #8717: dots answers its own list (Ctrl+Comma among these keys), tested in useDotsChords.dom.test.ts (was: all but grok)
describe.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "grok" && id !== "dots"))("the %s layout", (layout) => {
  // back and forward answer in every layout (#9858), tested in useShellNavigation.history.dom.test.ts;
  // Cmd+Shift+I opens the model menu in Claude's (#11827), tested in useShellNavigation.chords.dom.test.ts
  it.each(CHORDS.filter(([name]) => name !== "Cmd+[" && name !== "Cmd+]" && !(layout === "claude" && name === "Cmd+Shift+I")))("leaves %s to Sagax's own chords", async (_name, key, mods) => {
    await mount(layout);
    await open("nova");
    const before = state;
    expect(await press(key, mods)).toEqual({ taken: false, prevented: false });
    expect(state).toBe(before);
    expect(stepBot).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
  });
});
