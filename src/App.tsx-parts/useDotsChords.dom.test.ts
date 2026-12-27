// @vitest-environment happy-dom
// #8717: in the dots layout the app-wide chords are the ones published for
// the app that hosts that conversation: Cmd/Ctrl+L goes to the browser's
// address, Cmd/Ctrl+Shift+N opens a chat that is not remembered,
// Cmd/Ctrl+Option+P, Cmd/Ctrl+Shift+A and Cmd/Ctrl+Shift+U pin, archive and
// mark the open chat unread, Control+Shift+V presses the bar's Call on
// macOS, Ctrl+Comma opens Settings, and Cmd/Ctrl+Shift+F answers nothing.
// In every other layout the handler leaves each of these keys alone, the one
// exception being Cmd+Shift+F in the grok layout: #9103 (#8696) made it a
// chord of that layout's own list, pressing it to open the bot search.
import { act, createElement, Fragment, useEffect, useReducer, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { OPEN_PALETTE_EVENT, type PaletteScope } from "@/lib/command-palette-open";
import { endCall, startCall } from "@/lib/call";
import { pastChatsChord } from "@/lib/past-chats-chord";
import { DotsThreadHead } from "@/components/DotsThread";
import { DOTS_GO_TO_LINE_EVENT, DOTS_WORK_REVIEW_EVENT } from "@/lib/dots-events";
import { useLayoutChords } from "./useLayoutChords";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (id: string, pinned = false): Bot => ({
  id, threadId: `t-${id}`, name: id, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [],
  tasks: [{ threadId: `t-${id}`, title: "Open chat", createdAt: 2, pinned }, { threadId: `old-${id}`, title: "Older chat", createdAt: 1 }],
} as Bot);

let root: Root;
let container: HTMLDivElement;
let state: AppState;
let actions: Action[];
let answers: boolean[];
const called = vi.fn();
const stepBot = vi.fn((_delta: -1 | 1) => true);

function Harness({ selected }: { selected: string }) {
  const [current, apply] = useReducer(reducer, { ...initialState, connected: true, hydrated: true, selectedId: selected, bots: [bot("atlas"), bot("nova", true)] } as AppState);
  state = current;
  const dispatch = (action: Action) => { actions.push(action); apply(action); };
  const value = { state: current, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  return createElement(BotEditorStore, { value: value as never, children: createElement(Listener) });
}

function Listener() {
  const layoutChord = useLayoutChords({ stepBot, setDrawerOpen: () => {} });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { answers.push(layoutChord(event)); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layoutChord]);
  return createElement(Fragment, null, createElement(Frame), createElement("div", null,
    createElement(DotsThreadHead, { bot: state.bots[0]!, panelOpen: false, onOpen: () => {} }),
    createElement("input", { "data-browser-address": "", defaultValue: "https://example.com" }),
    createElement("span", { "data-dots-call": "" }, createElement("div", null, createElement("button", { type: "button", onClick: called }))),
    createElement("span", { "data-chat-bubbles": "" }, createElement("div", null, createElement("span", { "data-chat-bubble": "" })))));
}

/** The frame's half: the find bar for a line and the work review sheet (#8717), drawn where the chord's event reaches. */
function Frame() {
  const [find, setFind] = useState(false);
  const [review, setReview] = useState(false);
  useEffect(() => {
    const go = () => setFind(true);
    const open = () => setReview(true);
    window.addEventListener(DOTS_GO_TO_LINE_EVENT, go);
    window.addEventListener(DOTS_WORK_REVIEW_EVENT, open);
    return () => { window.removeEventListener(DOTS_GO_TO_LINE_EVENT, go); window.removeEventListener(DOTS_WORK_REVIEW_EVENT, open); };
  }, []);
  return createElement(Fragment, null,
    find && createElement("div", { "data-chat-find": "" }, createElement("input", { type: "text", "aria-label": "Find in this conversation" })),
    review && createElement("div", { "data-work-review": "", role: "dialog", "aria-label": "Finished work" },
      createElement("button", { type: "button", "data-work-review-close": "", "aria-label": "Close", onClick: () => setReview(false) })));
}

async function mount(layout: InterfaceLayoutId, platform: "darwin" | "win32" = "darwin", selected = "atlas") {
  interfaceLayoutChoice.set(layout);
  (window as unknown as { ogb?: unknown }).ogb = { platform };
  await act(async () => { root.render(createElement(Harness, { selected })); });
}

/** Press a key on the window; says whether the handler took it and whether it stopped the browser's own. */
async function press(key: string, mods: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
  answers = [];
  await act(async () => { document.body.dispatchEvent(event); });
  return { taken: answers[0], prevented: event.defaultPrevented };
}
const TAKEN = { taken: true, prevented: true };

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  answers = [];
  actions = [];
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  document.querySelectorAll("[role=dialog]").forEach((node) => node.remove());
  delete (window as unknown as { ogb?: unknown }).ogb;
  endCall();
  interfaceLayoutChoice.set("sagax");
  pastChatsChord.set(null);
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
  vi.clearAllMocks();
});

describe("the dots layout's chords", () => {
  it.each([["darwin", { metaKey: true }], ["win32", { ctrlKey: true }]] as const)("goes to a line with Cmd/Ctrl+L: the find bar's field, filled with what is typed (%s)", async (platform, mod) => {
    await mount("dots", platform);
    expect(await press("l", mod)).toEqual(TAKEN);
    const input = document.querySelector<HTMLInputElement>("[data-chat-find] input")!;
    expect(input.value).toBe("");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "third line");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("third line");
    expect(actions).toEqual([]);
  });

  it("takes Cmd+L with no transcript on screen, so it never quotes", async () => {
    await mount("dots");
    container.querySelector("[data-chat-bubbles]")!.remove();
    expect(await press("l", { metaKey: true })).toEqual({ taken: true, prevented: false });
  });

  it.each([["darwin", "∑", { metaKey: true, altKey: true, code: "KeyU" }], ["win32", "u", { ctrlKey: true, altKey: true, code: "KeyU" }]] as const)("opens the work review sheet with Cmd/Ctrl+Option+U, then closes it on the chord with the sheet open (%s)", async (_platform, key, mod) => {
    await mount("dots", _platform);
    expect(await press(key, mod)).toEqual(TAKEN);
    expect(document.querySelector("[data-work-review]")).not.toBeNull();
    // the sheet is open: the chord comes again, and closes it (a dialog, so the generic MODAL guard would swallow it)
    expect(await press(key, mod)).toEqual(TAKEN);
    expect(document.querySelector("[data-work-review]")).toBeNull();
    expect(await press(key, mod)).toEqual(TAKEN);
    expect(document.querySelector("[data-work-review]")).not.toBeNull();
    await act(async () => { document.querySelector<HTMLElement>("[data-work-review-close]")!.click(); });
    expect(document.querySelector("[data-work-review]")).toBeNull();
    expect(actions).toEqual([]);
  });

  it("answers a held Option+U once, and waits under a window over the conversation", async () => {
    await mount("dots");
    expect(await press("U", { metaKey: true, altKey: true, code: "KeyU", repeat: true })).toEqual({ taken: true, prevented: false });
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    expect(await press("U", { metaKey: true, altKey: true, code: "KeyU" })).toEqual({ taken: true, prevented: false });
    expect(document.querySelector("[data-work-review]")).toBeNull();
    expect(actions).toEqual([]);
  });

  it("opens a chat that is not remembered with Cmd+Shift+N, never a group", async () => {
    await mount("dots");
    expect(await press("N", { metaKey: true, shiftKey: true })).toEqual(TAKEN);
    expect(actions).toEqual([{ type: "newTask", botId: "atlas", confidential: true }]);
  });

  it.each([["darwin", "®", { metaKey: true }], ["win32", "r", { ctrlKey: true }]] as const)("renames only the open thread (%s)", async (platform, key, mod) => {
    await mount("dots", platform);
    const rename = () => press(key, { ...mod, altKey: true, code: "KeyR" });
    expect(await rename()).toEqual(TAKEN);
    const field = document.activeElement as HTMLInputElement;
    expect(field.value).toBe("Open chat");
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(field.isConnected).toBe(false);
    expect(actions).toEqual([]);
    expect(await rename()).toEqual(TAKEN);
    const input = document.activeElement as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "  Next steps  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(actions).toEqual([{ type: "renameTask", botId: "atlas", threadId: "t-atlas", title: "Next steps" }]);
    expect(state.bots[0]!.tasks?.map((task) => task.title)).toEqual(["Next steps", "Older chat"]);
    expect(state.bots[0]!.name).toBe("atlas");
    expect(input.isConnected).toBe(false);
  });

  it("pins the open chat with Cmd+Option+P, and unpins a pinned one", async () => {
    await mount("dots");
    expect(await press("π", { metaKey: true, altKey: true, code: "KeyP" })).toEqual(TAKEN);
    expect(actions).toEqual([{ type: "updateTask", botId: "atlas", threadId: "t-atlas", patch: { pinned: true } }]);
  });

  it("unpins with Ctrl+Alt+P on Windows", async () => {
    await mount("dots", "win32", "nova");
    expect(await press("p", { ctrlKey: true, altKey: true, code: "KeyP" })).toEqual(TAKEN);
    expect(actions).toEqual([{ type: "updateTask", botId: "nova", threadId: "t-nova", patch: { pinned: false } }]);
  });

  it("archives the open chat with Cmd+Shift+A", async () => {
    await mount("dots");
    vi.spyOn(Date, "now").mockReturnValue(1234);
    expect(await press("A", { metaKey: true, shiftKey: true })).toEqual(TAKEN);
    expect(actions).toEqual([{ type: "updateTask", botId: "atlas", threadId: "t-atlas", patch: { archivedAt: 1234 } }]);
    vi.restoreAllMocks();
  });

  it("marks the open chat unread with Cmd+Shift+U", async () => {
    await mount("dots");
    expect(await press("U", { metaKey: true, shiftKey: true })).toEqual(TAKEN);
    expect(actions).toEqual([{ type: "markUnread", botId: "atlas" }]);
  });

  it("presses the bar's Call with Control+Shift+V on macOS, not during that call and not on Windows", async () => {
    await mount("dots");
    expect(await press("V", { ctrlKey: true, shiftKey: true })).toEqual(TAKEN);
    expect(called).toHaveBeenCalledTimes(1);
    startCall("atlas");
    expect(await press("V", { ctrlKey: true, shiftKey: true })).toEqual(TAKEN);
    expect(called).toHaveBeenCalledTimes(1);
    endCall();
    await mount("dots", "win32");
    expect(await press("V", { ctrlKey: true, shiftKey: true })).toEqual({ taken: false, prevented: false });
    expect(called).toHaveBeenCalledTimes(1);
  });

  it("answers a held key once, and waits under a window over the conversation", async () => {
    await mount("dots");
    expect(await press("U", { metaKey: true, shiftKey: true, repeat: true })).toEqual({ taken: true, prevented: false });
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    expect(await press("A", { metaKey: true, shiftKey: true })).toEqual({ taken: true, prevented: false });
    expect(actions).toEqual([]);
  });

  it("opens Settings with Ctrl+Comma where no desktop menu holds the chord, and leaves it to that menu otherwise", async () => {
    await mount("dots", "win32");
    expect(await press(",", { ctrlKey: true })).toEqual(TAKEN);
    expect(state.appSettingsOpen).toBe(true);
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    await mount("dots", "win32");
    (window as unknown as { ogb: Record<string, unknown> }).ogb.onOpenAppSettings = () => () => {};
    expect(await press(",", { ctrlKey: true })).toEqual({ taken: false, prevented: false });
  });

  it.each([["darwin", { metaKey: true }], ["win32", { ctrlKey: true }]] as const)("goes to the next layout with Cmd/Ctrl+Shift+B, and leaves the chord to that layout from then on (%s)", async (platform, mod) => {
    await mount("dots", platform);
    expect(await press("B", { ...mod, shiftKey: true })).toEqual(TAKEN);
    expect(interfaceLayoutChoice.get()).toBe("sagax");
    expect(await press("B", { ...mod, shiftKey: true })).toEqual({ taken: false, prevented: false });
    expect(interfaceLayoutChoice.get()).toBe("sagax");
    expect(actions).toEqual([]);
  });

  it("answers a held Cmd+Shift+B once: its repeats never reach the next layout's chord", async () => {
    await mount("dots");
    expect(await press("B", { metaKey: true, shiftKey: true })).toEqual(TAKEN);
    expect(await press("B", { metaKey: true, shiftKey: true, repeat: true })).toEqual(TAKEN);
    expect(await press("B", { metaKey: true, shiftKey: true, repeat: true })).toEqual(TAKEN);
    expect(interfaceLayoutChoice.get()).toBe("sagax");
    // a new press is the worn layout's own again
    expect(await press("B", { metaKey: true, shiftKey: true })).toEqual({ taken: false, prevented: false });
  });

  it("changes no layout under a window over the conversation", async () => {
    await mount("dots");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    expect(await press("B", { metaKey: true, shiftKey: true })).toEqual({ taken: true, prevented: false });
    expect(interfaceLayoutChoice.get()).toBe("dots");
  });

  it.each([["darwin", "meta+shift+f", { metaKey: true }], ["win32", "ctrl+shift+f", { ctrlKey: true }]] as const)("searches past chats with the chord the person assigned, once per press (%s)", async (platform, chord, mod) => {
    pastChatsChord.set(chord);
    await mount("dots", platform);
    const scopes: (PaletteScope | undefined)[] = [];
    const onOpen = (event: Event) => { scopes.push((event as CustomEvent<PaletteScope>).detail); };
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    expect(await press("F", { ...mod, shiftKey: true })).toEqual(TAKEN);
    expect(await press("F", { ...mod, shiftKey: true, repeat: true })).toEqual({ taken: true, prevented: false });
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    expect(await press("F", { ...mod, shiftKey: true })).toEqual({ taken: true, prevented: false });
    window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    expect(scopes).toEqual(["chats"]);
    expect(actions).toEqual([]);
  });

  // the bot panel and the profile card are marked up as dialogs, and are no window over the conversation
  it.each(["app-docked-panel", "data-dots-profile-card"])("answers the next layout and the assigned chord with a side panel open (%s)", async (panel) => {
    pastChatsChord.set("meta+shift+f");
    await mount("dots");
    const card = document.createElement("div");
    card.setAttribute("role", "dialog");
    if (panel.startsWith("data-")) card.setAttribute(panel, "");
    else card.className = panel;
    document.body.append(card);
    const scopes: unknown[] = [];
    const onOpen = () => { scopes.push(1); };
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    expect(await press("F", { metaKey: true, shiftKey: true })).toEqual(TAKEN);
    window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    expect(scopes).toHaveLength(1);
    expect(await press("B", { metaKey: true, shiftKey: true })).toEqual(TAKEN);
    expect(interfaceLayoutChoice.get()).toBe("sagax");
    card.remove();
  });

  it("never lets an assigned chord take another row's, and answers it in the Dots layout only", async () => {
    pastChatsChord.set("meta+l");
    await mount("dots");
    const scopes: unknown[] = [];
    const onOpen = () => { scopes.push(1); };
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    await press("l", { metaKey: true });
    expect(document.querySelector("[data-chat-find]")).not.toBeNull();
    pastChatsChord.set("meta+shift+f");
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    await mount("claude");
    expect(await press("F", { metaKey: true, shiftKey: true })).toEqual({ taken: false, prevented: false });
    window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    expect(scopes).toEqual([]);
  });

  it("does not answer Sagax's own Cmd+Shift+F, which the list does not have", async () => {
    await mount("dots");
    expect(await press("F", { metaKey: true, shiftKey: true })).toEqual({ taken: true, prevented: false });
    expect(actions).toEqual([]);
  });

  it("leaves the keys of the other lists alone", async () => {
    await mount("dots");
    // the brackets are back and forward in every layout (#9858)
    for (const [key, mods] of [["ArrowUp", { altKey: true }], ["Tab", { ctrlKey: true }], ["Enter", { metaKey: true }], ["M", { metaKey: true, shiftKey: true }], ["k", { metaKey: true }], ["P", { metaKey: true, shiftKey: true }], ["b", { metaKey: true }]] as const) {
      expect(await press(key, mods), key).toEqual({ taken: false, prevented: false });
    }
    expect(stepBot).not.toHaveBeenCalled();
    expect(actions).toEqual([]);
  });
});

// each chord the dots layout binds, pressed in every other layout
const CHORDS: [string, string, KeyboardEventInit][] = [
  ["Cmd+L", "l", { metaKey: true }],
  ["Cmd+Shift+N", "N", { metaKey: true, shiftKey: true }],
  ["Cmd+Option+R", "®", { metaKey: true, altKey: true, code: "KeyR" }],
  ["Cmd+Option+U", "∑", { metaKey: true, altKey: true, code: "KeyU" }],
  ["Cmd+Option+P", "π", { metaKey: true, altKey: true, code: "KeyP" }],
  ["Cmd+Shift+A", "A", { metaKey: true, shiftKey: true }],
  ["Cmd+Shift+U", "U", { metaKey: true, shiftKey: true }],
  ["Control+Shift+V", "V", { ctrlKey: true, shiftKey: true }],
  ["Cmd+Shift+B", "B", { metaKey: true, shiftKey: true }],
];

describe.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "dots"))("the %s layout", (layout) => {
  it.each(CHORDS)("leaves %s to Sagax's own chords", async (_name, key, mods) => {
    await mount(layout);
    const before = state;
    expect(await press(key, mods)).toEqual({ taken: false, prevented: false });
    expect(interfaceLayoutChoice.get()).toBe(layout);
    expect(state).toBe(before);
    expect(actions).toEqual([]);
    expect(called).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(container.querySelector("[data-browser-address]"));
  });

  // Cmd+Shift+F: the grok layout's own chord opening the bot search
  // (#9103, #8696); every other layout leaves it to Sagax's own search chord.
  it(layout === "grok" ? "takes Cmd+Shift+F as its own chord, opening the bot search" : "leaves Cmd+Shift+F to Sagax's own chords", async () => {
    await mount(layout);
    const before = state;
    const scopes: (PaletteScope | undefined)[] = [];
    const onOpen = (event: Event) => { scopes.push((event as CustomEvent<PaletteScope>).detail); };
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    const result = await press("F", { metaKey: true, shiftKey: true });
    window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    if (layout === "grok") {
      expect(result).toEqual(TAKEN);
      expect(scopes).toEqual(["bots"]);
    } else {
      expect(result).toEqual({ taken: false, prevented: false });
      expect(scopes).toEqual([]);
    }
    expect(state).toBe(before);
    expect(actions).toEqual([]);
    expect(called).not.toHaveBeenCalled();
  });
});
