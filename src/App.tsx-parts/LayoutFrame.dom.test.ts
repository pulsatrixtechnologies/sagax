// @vitest-environment happy-dom
// The frame a layout draws around the main column: the Dots layout's work
// review sheet (#8717) opens over the conversation; every other layout, Sagax
// first, gets the main column back untouched.
import { act, createElement, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, BotEditorStore, initialState, reducer, type Action, type AppState, type Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { setLocale } from "@/lib/i18n";
import { DOTS_WORK_REVIEW_EVENT } from "@/lib/dots-events";
import { useLayoutChords } from "./useLayoutChords";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));

const { LayoutFrame } = await import("./LayoutFrame");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (id: string, name: string, patch: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [], ...patch,
} as Bot);
const team = [bot("atlas", "Atlas"), bot("nova", "Nova", { chiefOfStaff: true })];

let root: Root;
let container: HTMLDivElement;
let dispatched: Action[];

async function draw(state: Partial<AppState> = {}) {
  const value = {
    state: { ...initialState, connected: true, hydrated: true, selectedId: "atlas", bots: team, config: { profile: { name: "Sample Person" } }, ...state } as AppState,
    dispatch: (action: Action) => { dispatched.push(action); },
    flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
  };
  const frame = createElement(LayoutFrame, null, createElement("main", { "data-test-main": "" }));
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: createElement("div", { "data-test-host": "" }, frame) })); });
}
const host = () => container.querySelector("[data-test-host]")!;

/** The frame under the app shell's chord listener: the shell's handler runs
 * on every key that bubbles from the column, as in the real app. */
function ChordHarness() {
  const [current, apply] = useReducer(reducer, { ...initialState, connected: true, hydrated: true, selectedId: "atlas", bots: team, config: { profile: { name: "Sample Person" } } } as AppState);
  const value = { state: current, dispatch: (action: Action) => { dispatched.push(action); apply(action); }, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  return createElement(BotEditorStore, { value: value as never, children: createElement(FrameWithChords) });
}
function FrameWithChords() {
  const chord = useLayoutChords({ stepBot: () => true, setDrawerOpen: () => {} });
  return createElement("div", {
    "data-test-host": "",
    onKeyDown: (event: KeyboardEvent) => { chord(event); },
  }, createElement(LayoutFrame, null, createElement("main", { "data-test-main": "" })));
}

/** Draw under the app's key listener: true when the shell's handler took the key and it stopped the browser's own. */
async function pressUnderChord(key: string, mods: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
  const main = host().querySelector("main")!;
  await act(async () => { main.dispatchEvent(event); });
  return { taken: event.defaultPrevented };
}
const sheet = () => host().querySelector("[data-work-review]");

beforeEach(() => {
  setLocale("en");
  dispatched = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

describe("a layout without the rounds top", () => {
  it("says on the root which layout is worn, for the layout's own sheet and the windows drawn outside the shell (#10941)", async () => {
    for (const id of INTERFACE_LAYOUT_IDS) {
      await act(async () => { interfaceLayoutChoice.set(id); });
      await draw();
      expect(document.documentElement.dataset.interfaceLayout).toBe(id);
    }
  });

  it("gives the main column back untouched, and opens nothing", async () => {
    for (const id of INTERFACE_LAYOUT_IDS) {
      interfaceLayoutChoice.set(id);
      await draw();
      expect(host().children).toHaveLength(1);
      expect(host().firstElementChild!.hasAttribute("data-test-main")).toBe(true);
    }
    expect(dispatched).toEqual([]);
  });
});

describe("the work review sheet under the app's chord listener (#8717)", () => {
  /** The real sheet over the real frame, the shell's chords listening. */
  async function drawSheet() {
    (window as unknown as { ogb?: unknown }).ogb = { platform: "darwin" };
    interfaceLayoutChoice.set("dots");
    await act(async () => { root.render(createElement(ChordHarness)); });
  }

  it("opens on the work review event, takes focus and closes on Escape from the composer", async () => {
    await drawSheet();
    expect(sheet()).toBeNull();
    // the event the sheet answers on is what the chord's handler raises
    // (useDotsChords.ts); the chord itself, pressed for real, is below
    await act(async () => { window.dispatchEvent(new Event(DOTS_WORK_REVIEW_EVENT)); });
    const open = sheet();
    expect(open).not.toBeNull();
    expect(open!.getAttribute("role")).toBe("dialog");
    // the sheet holds focus while open, so Escape answers where the person types
    expect(document.activeElement).toBe(open);
    // and the conversation's composer under it, as when the chord opened it from there
    const composer = host().querySelector("main")!;
    composer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(sheet()).not.toBeNull();
    await act(async () => { (document.activeElement ?? composer).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(sheet()).toBeNull();
    expect(dispatched).toEqual([]);
  });

  it("draws no ring around the whole sheet that takes focus", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const css = readFileSync(fileURLToPath(new URL("../styles.css", `file://${__filename}`)), "utf8");
    // alone or in the list of the windows that share the rule
    expect(css).toMatch(/\[data-work-review\]:focus-visible[^{}]*\{\s*outline:\s*none;/);
  });

  it("lists the main bot's delivered files", async () => {
    await drawSheet();
    await act(async () => { window.dispatchEvent(new Event(DOTS_WORK_REVIEW_EVENT)); });
    await vi.waitFor(() => expect([...vi.mocked(api).mock.calls, ...vi.mocked(fetch).mock.calls].map(([path]) => String(path))).toContain("/api/threads/t-nova/files"));
  });

  it("opens and closes again on Cmd+Option+U pressed for real, with the sheet over the conversation", async () => {
    await drawSheet();
    host().querySelector("main")!.setAttribute("data-chat-bubbles", "");
    expect(await pressUnderChord("∑", { metaKey: true, altKey: true, code: "KeyU" })).toEqual({ taken: true });
    expect(sheet()).not.toBeNull();
    expect(await pressUnderChord("∑", { metaKey: true, altKey: true, code: "KeyU" })).toEqual({ taken: true });
    expect(sheet()).toBeNull();
    expect(dispatched).toEqual([]);
  });
});
