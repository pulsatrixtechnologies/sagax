// @vitest-environment happy-dom
// Interface layouts, lot D4a (M-20261217-036, #8348): the frame a layout draws
// around the main column. The `rounds` top (Claude Duet) puts its three round
// buttons over a centred column and opens the person's Primary Bot once at
// launch, Duet's one thread; every other layout, Sagax first, gets the main
// column back untouched, so the default window draws exactly as before.
// The review of #8360: only a conversation is centred; the pages that need the
// window's width (Code, My apps, the published pages, the profiles) and a
// split view keep it under the rounds. The rounds row lends its two free
// sides to the conversation's header (src/components/rounds-slot.tsx).
import { act, createElement, useReducer } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { selectLayoutForViewport } from "@/testing/layout-viewport";
import { hiddenKey } from "@/lib/sidebar-hidden";
import { setLocale } from "@/lib/i18n";
import { insertSection, MAIN_LEAF, setSplitLayout } from "@/lib/split-view";
import { useRoundsSlots } from "@/components/rounds-slot";
import { DOTS_WORK_REVIEW_EVENT } from "@/lib/dots-events";
import { useLayoutChords } from "./useLayoutChords";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));

const { LayoutFrame } = await import("./LayoutFrame");
const { resetPrimaryBotLaunchForTests } = await import("@/lib/primary-bot-launch");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (id: string, name: string, patch: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [], ...patch,
} as Bot);
const team = [bot("atlas", "Atlas"), bot("nova", "Nova", { chiefOfStaff: true })];

let root: Root;
let container: HTMLDivElement;
let dispatched: Action[];

async function draw(state: Partial<AppState> = {}, { fullWidth = false, child = createElement("main", { "data-test-main": "" }) } = {}) {
  const value = {
    state: { ...initialState, connected: true, hydrated: true, selectedId: "atlas", bots: team, config: { profile: { name: "Sample Person" } }, ...state } as AppState,
    dispatch: (action: Action) => { dispatched.push(action); },
    flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
  };
  const frame = createElement(LayoutFrame, { botId: "atlas", botListOpen: false, onOpenBotList: () => {}, fullWidth, children: child });
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: createElement("div", { "data-test-host": "" }, frame) })); });
}
const host = () => container.querySelector("[data-test-host]")!;
const opens = () => dispatched.filter((action) => action.type === "select").map((action) => (action as { id: string }).id);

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
  }, createElement(LayoutFrame, { botId: "atlas", botListOpen: false, onOpenBotList: () => {}, children: createElement("main", { "data-test-main": "" }) }));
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
  resetPrimaryBotLaunchForTests();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  interfaceLayoutChoice.set("sagax");
  setSplitLayout(MAIN_LEAF);
  vi.unstubAllGlobals();
});

describe("a layout without the rounds top", () => {
  it("gives the main column back untouched, and opens nothing", async () => {
    for (const id of INTERFACE_LAYOUT_IDS.filter((layout) => layout !== "duet")) {
      selectLayoutForViewport(id);
      await draw();
      expect(host().children).toHaveLength(1);
      expect(host().firstElementChild!.hasAttribute("data-test-main")).toBe(true);
      expect(container.querySelector("[data-rounds-header]")).toBeNull();
    }
    expect(dispatched).toEqual([]);
  });
});

describe("the rounds top over a centred column (Claude Duet)", () => {
  it("draws the three rounds over the main column, centred", async () => {
    selectLayoutForViewport("duet");
    await draw();
    const frame = host().querySelector<HTMLElement>("[data-layout-frame]")!;
    expect(frame).not.toBeNull();
    const rounds = frame.querySelector<HTMLElement>("[data-rounds-header]")!;
    const column = frame.querySelector<HTMLElement>("[data-layout-column]")!;
    // the rounds over the column, at the column's width
    expect(rounds.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rounds.parentElement!.className).toContain("max-w-[760px]");
    expect(column.getAttribute("data-layout-column")).toBe("centered");
    expect(column.className).toContain("max-w-[760px]");
    expect(column.querySelector("[data-test-main]")).not.toBeNull();
  });

  it("gives the pages that need width, and a split view, the whole window under the rounds", async () => {
    selectLayoutForViewport("duet");
    await draw({}, { fullWidth: true });
    const column = () => host().querySelector<HTMLElement>("[data-layout-column]")!;
    expect(host().querySelector("[data-rounds-header]")).not.toBeNull();
    expect(column().getAttribute("data-layout-column")).toBe("full");
    expect(column().className).not.toContain("max-w-[760px]");
    await draw();
    expect(column().getAttribute("data-layout-column")).toBe("centered");
    setSplitLayout(insertSection(MAIN_LEAF, { kind: "bot", botId: "nova" }, "right").layout);
    await draw();
    expect(column().getAttribute("data-layout-column")).toBe("full");
  });

  it("lends the rounds row's two free sides to the conversation's header", async () => {
    selectLayoutForViewport("duet");
    function Header() {
      const slots = useRoundsSlots();
      return createElement("i", null,
        slots.start && createPortal(createElement("b", { "data-test-pages": "" }), slots.start),
        slots.end && createPortal(createElement("b", { "data-test-controls": "" }), slots.end));
    }
    await draw({}, { child: createElement(Header) });
    const rounds = host().querySelector<HTMLElement>("[data-rounds-header]")!;
    const pages = rounds.querySelector("[data-test-pages]")!;
    const controls = rounds.querySelector("[data-test-controls]")!;
    // the pages after the menu round, the controls before the account round
    expect(rounds.querySelector("[data-rounds-menu]")!.compareDocumentPosition(pages) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(controls.compareDocumentPosition(rounds.querySelector("[data-rounds-account]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // and none outside the frame's rounds
    selectLayoutForViewport("sagax");
    await draw({}, { child: createElement(Header) });
    expect(host().querySelector("[data-test-controls]")).toBeNull();
  });

  it("opens the Primary Bot's conversation once, at launch", async () => {
    selectLayoutForViewport("duet");
    await draw();
    expect(opens()).toEqual(["nova"]);
    dispatched = [];
    // the person goes to another bot: the frame never pulls them back
    await draw({ selectedId: "atlas" });
    expect(opens()).toEqual([]);
  });

  it("waits for the snapshot and the person's identity before choosing", async () => {
    selectLayoutForViewport("duet");
    await draw({ hydrated: undefined });
    await draw({ config: null });
    expect(opens()).toEqual([]);
    await draw();
    expect(opens()).toEqual(["nova"]);
  });

  it("keeps the conversation on screen when it already is the Primary Bot's, or when there is none to open", async () => {
    selectLayoutForViewport("duet");
    await draw({ selectedId: "nova" });
    expect(opens()).toEqual([]);
    resetPrimaryBotLaunchForTests();
    await draw({ bots: [bot("atlas", "Atlas")] });
    expect(opens()).toEqual([]);
    resetPrimaryBotLaunchForTests();
    // a Primary Bot the person hid from the list stays hidden
    await draw({ sidebarHiddenKeys: new Set([hiddenKey("bot", "nova")]) });
    expect(opens()).toEqual([]);
  });

  it("never opens another person's Primary Bot shared with the viewer", async () => {
    selectLayoutForViewport("duet");
    await draw({
      bots: [bot("atlas", "Atlas"), bot("nova", "Nova", { chiefOfStaff: true, ownerUserId: "someone-else" } as Partial<Bot>)],
      config: { profile: { name: "Sample Person" }, viewer: { principalId: "me" } } as AppState["config"],
    });
    expect(opens()).toEqual([]);
  });
});

describe("the work review sheet under the app's chord listener (#8717)", () => {
  /** The real sheet over the real frame, the shell's chords listening. */
  async function drawSheet() {
    (window as unknown as { ogb?: unknown }).ogb = { platform: "darwin" };
    selectLayoutForViewport("dots");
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
