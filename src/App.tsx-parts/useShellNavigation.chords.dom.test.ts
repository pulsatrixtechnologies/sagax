// @vitest-environment happy-dom
// #8697: the shell's key listener, with the real store. Sagax's own layout
// keeps Cmd+Shift+[ and ] for the previous and next bot and gives Alt+Up/Down
// no app-wide job; the grok layout changes bot with Alt+Up/Down
// and Control+Tab, and no longer answers Cmd+Shift+[ and ].
import { createStoreSource, StoreSourceContext } from "@/state/store-selector";
import { act, createElement, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, reducer, type AppState, type Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { isScreenPanelOpen, setScreenPanelOpen } from "@/lib/screen-panel";
import { loadSidebarDensity, setSidebarDensity, SIDEBAR_DENSITY_KEY, SIDEBAR_EXPANDED_DENSITY_KEY } from "@/lib/sidebar-preferences";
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

function Shell() {
  const { composeOpen, composeGroup } = useShellNavigation();
  return composeOpen ? createElement("div", { "data-compose": composeGroup ? "group" : "chat" }) : null;
}

const dispatched = vi.fn();
function Harness() {
  const [current, apply] = useReducer(reducer, { ...initialState, connected: true, hydrated: true, selectedId: "atlas", bots: [bot("atlas"), bot("nova"), bot("iris")] } as AppState);
  state = current;
  const value = { state: current, dispatch: (action: Parameters<typeof apply>[0]) => { dispatched(action); apply(action); }, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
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
  it("wraps between bots with no conversation list", async () => {
    await mount(layout);
    // With no conversation rows (rail or closed sidebar), preserve bot navigation.
    expect(await press("]", { metaKey: true, shiftKey: true })).toBe(true);
    expect(state.selectedId).toBe("nova");
    await press("[", { metaKey: true, shiftKey: true });
    await press("[", { metaKey: true, shiftKey: true });
    expect(state.selectedId).toBe("iris");
  });

  // the brackets are back and forward (#9858): useShellNavigation.history.dom.test.ts
  it("gives Alt+Up/Down and Control+Tab no app-wide job", async () => {
    await mount(layout);
    for (const [key, mods] of [["ArrowDown", { altKey: true }], ["ArrowUp", { altKey: true }], ["ArrowLeft", { altKey: true }], ["ArrowRight", { altKey: true }], ["Tab", { ctrlKey: true }]] as const) {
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

// D-20261226-016: the chord wears the next layout in Dots, and is that layout's own from then on
it("opens New chat in Dots, and Cmd+Shift+B changes the layout before it ever opens the bot's screen", async () => {
  await mount("dots");
  expect(await press("n", { metaKey: true })).toBe(true);
  expect(container.querySelector("[data-compose=chat]")).not.toBeNull();
  await press("n", { metaKey: true });
  try {
    expect(await press("B", { metaKey: true, shiftKey: true })).toBe(true);
    expect(interfaceLayoutChoice.get()).toBe("sagax");
    expect(isScreenPanelOpen()).toBe(false);
    expect(await press("B", { metaKey: true, shiftKey: true })).toBe(true);
    expect(isScreenPanelOpen()).toBe(true);
  } finally {
    setScreenPanelOpen(false);
  }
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

  it("goes to the next and the previous bot with Alt+Right and Alt+Left", async () => {
    await mount("grok");
    expect(await press("ArrowRight", { altKey: true })).toBe(true);
    expect(state.selectedId).toBe("nova");
    await press("ArrowLeft", { altKey: true });
    await press("ArrowLeft", { altKey: true });
    expect(state.selectedId).toBe("iris");
  });

  // on a Mac the two keys move a caret by a word: a field keeps them, empty or not
  it.each([
    ["the message box, empty", '<textarea data-at=""></textarea>'],
    ["the message box, with words", '<textarea data-at="">two words</textarea>'],
    ["a search field, empty", '<input data-at="">'],
    ["a rename field just emptied", '<input data-at="" value="">'],
    ["a list of choices", '<select data-at=""><option>One</option></select>'],
    ["a rich text field", '<div contenteditable="true"><b data-at="">word</b></div>'],
  ])("leaves Alt+Left and Alt+Right to %s", async (_name, html) => {
    await mount("grok");
    const host = document.body.appendChild(document.createElement("div"));
    host.innerHTML = html;
    try {
      for (const key of ["ArrowLeft", "ArrowRight"]) {
        const event = new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true });
        await act(async () => { host.querySelector("[data-at]")!.dispatchEvent(event); });
        expect(event.defaultPrevented, key).toBe(false);
        expect(state.selectedId, key).toBe("atlas");
      }
    } finally { host.remove(); }
  });

  it.each([
    ["Settings or another dialog", '<div role="dialog" aria-modal="true"></div>', false],
    ["the bot search", "<dialog open></dialog>", false],
    ["a confirmation", '<div role="alertdialog"></div>', false],
    ["a menu", '<div role="menu"></div>', false],
    ["a list of choices", '<ul role="listbox"></ul>', false],
    ["a popover", '<div data-anchored-popover=""></div>', false],
    ["the model menu", '<div class="popover-surface" role="group"></div>', false],
    ["the New picker", '<div data-compose-to=""></div>', false],
    ["a tooltip, which holds no keyboard", '<div class="popover-surface" role="tooltip"></div>', true],
    ["the bot panel, which stands beside the page", '<aside class="app-docked-panel" role="dialog"></aside>', true],
  ])("with %s open, Alt+Left and Alt+Right change bot or wait", async (_name, html, changes) => {
    await mount("grok");
    const host = document.body.appendChild(document.createElement("div"));
    host.innerHTML = html;
    try {
      expect(await press("ArrowRight", { altKey: true })).toBe(changes);
      expect(state.selectedId).toBe(changes ? "nova" : "atlas");
      await press("ArrowLeft", { altKey: true });
      expect(state.selectedId).toBe("atlas");
    } finally { host.remove(); }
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

// A window over the page keeps the sidebar where it is. Cmd+B still collapses
// it once that window is gone, and a side panel is not such a window.
it("leaves the sidebar alone when Cmd+B is pressed with a dialog open", async () => {
  const media = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
    matches: query.includes("min-width"),
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false; },
  }) as MediaQueryList);
  setSidebarDensity("comfortable");
  const dialog = document.createElement("dialog");
  try {
    await mount("sagax");
    expect(await press("b", { metaKey: true })).toBe(true);
    expect(loadSidebarDensity()).toBe("icons");

    setSidebarDensity("comfortable");
    dialog.open = true;
    document.body.append(dialog);
    expect(dialog.matches("dialog[open]")).toBe(true);
    expect(await press("b", { metaKey: true })).toBe(true);
    expect(loadSidebarDensity()).toBe("comfortable");

    dialog.remove();
    setSidebarDensity("comfortable");
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    document.body.append(sheet);
    expect(await press("b", { metaKey: true })).toBe(true);
    expect(loadSidebarDensity()).toBe("comfortable");
    sheet.removeAttribute("aria-modal");
    const field = document.createElement("button");
    sheet.append(field);
    field.focus();
    expect(await press("b", { metaKey: true })).toBe(true);
    expect(loadSidebarDensity()).toBe("comfortable");
    field.blur();
    expect(await press("b", { metaKey: true })).toBe(true);
    expect(loadSidebarDensity()).toBe("icons");
    setSidebarDensity("comfortable");
    sheet.remove();

    const panel = document.createElement("aside");
    panel.className = "app-docked-panel";
    panel.setAttribute("role", "dialog");
    document.body.append(panel);
    expect(await press("b", { metaKey: true })).toBe(true);
    expect(loadSidebarDensity()).toBe("icons");
    // a docked panel takes the focus when it opens: the sidebar beside it still folds
    setSidebarDensity("comfortable");
    const inside = document.createElement("button");
    panel.append(inside);
    inside.focus();
    expect(document.activeElement).toBe(inside);
    expect(await press("b", { metaKey: true })).toBe(true);
    expect(loadSidebarDensity()).toBe("icons");
    panel.className = "";
    for (const card of ["data-dots-profile-card", "data-dots-work-card"]) {
      setSidebarDensity("comfortable");
      panel.setAttribute(card, "");
      expect(await press("b", { metaKey: true })).toBe(true);
      expect.soft(loadSidebarDensity(), card).toBe("icons");
      panel.removeAttribute(card);
    }
    panel.remove();
  } finally {
    dialog.remove();
    document.querySelector("[aria-modal=true]")?.remove();
    document.querySelector(".app-docked-panel")?.remove();
    localStorage.removeItem(SIDEBAR_DENSITY_KEY);
    localStorage.removeItem(SIDEBAR_EXPANDED_DENSITY_KEY);
    media.mockRestore();
  }
});

it("starts a conversation with the current bot instead of showing the picker in Claude", async () => {
  await mount("claude");
  expect(await press("n", { metaKey: true })).toBe(true);
  expect(container.querySelector("[data-compose]")).toBeNull();
  expect(dispatched).toHaveBeenCalledWith({ type: "newTask", botId: "atlas" });
});

it("walks conversation rows in order with digits, brackets and Control+Tab in Claude", async () => {
  await mount("claude");
  const list = document.createElement("section");
  list.dataset.recentThreads = "";
  container.append(list);
  const select = vi.fn();
  for (const id of ["first", "second", "third"]) {
    const row = document.createElement("button");
    row.dataset.sidebarThreadRow = id;
    row.onclick = () => {
      list.querySelector("[aria-current]")?.removeAttribute("aria-current");
      row.setAttribute("aria-current", "page");
      select(id);
    };
    list.append(row);
  }
  await press("2", { metaKey: true });
  expect(select).toHaveBeenLastCalledWith("second");
  await press("]", { metaKey: true, shiftKey: true });
  expect(select).toHaveBeenLastCalledWith("third");
  await press("Tab", { ctrlKey: true });
  expect(select).toHaveBeenLastCalledWith("first");
  await press("{", { ctrlKey: true, shiftKey: true, code: "BracketLeft" });
  expect(select).toHaveBeenLastCalledWith("third");
  expect(state.selectedId).toBe("atlas");
});

// #11827: the chords wait while anything is open over the page, and answer from the message box, where each switch puts the keyboard
it.each([
  ["nothing", "", true],
  ["a dialog", '<div role="dialog" aria-modal="true"></div>', false],
  ["a menu", '<div role="menu"></div>', false],
  ["a list of choices", '<ul role="listbox"></ul>', false],
  ["a popover", '<div data-anchored-popover=""></div>', false],
  ["the bot panel, which stands beside the page", '<aside class="app-docked-panel" role="dialog"></aside>', true],
])("with %s open in Claude, the conversation chords walk or wait", async (_name, html, walks) => {
  await mount("claude");
  const select = vi.fn();
  const list = container.appendChild(document.createElement("section"));
  list.dataset.recentThreads = "";
  for (const id of ["first", "second"]) {
    const row = list.appendChild(document.createElement("button"));
    row.dataset.sidebarThreadRow = id;
    row.onclick = () => select(id);
  }
  const host = container.appendChild(document.createElement("div"));
  host.innerHTML = html;
  const box = container.appendChild(document.createElement("textarea"));
  for (const [key, mods] of [["2", { metaKey: true }], ["]", { metaKey: true, shiftKey: true }], ["Tab", { ctrlKey: true }]] as const) {
    select.mockClear();
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods })); });
    expect(select, key).toHaveBeenCalledTimes(walks ? 1 : 0);
  }
  expect(state.selectedId).toBe("atlas");
});

it.each(INTERFACE_LAYOUT_IDS)("opens the message box's model menu with Cmd+Shift+I in Claude alone: %s", async (layout) => {
  await mount(layout);
  const host = container.appendChild(document.createElement("div"));
  host.innerHTML = '<div data-composer-shell=""><div data-tour="composer"><textarea></textarea></div><button data-tour="model"></button></div>';
  const chip = vi.fn();
  host.querySelector("button")!.onclick = chip;
  const taken = await press("I", { metaKey: true, shiftKey: true });
  expect(chip).toHaveBeenCalledTimes(layout === "claude" ? 1 : 0);
  if (layout !== "claude") return;
  expect(taken).toBe(true);
  await press("I", { metaKey: true, shiftKey: true, repeat: true });
  const dialog = container.appendChild(document.createElement("dialog"));
  dialog.open = true;
  await press("I", { metaKey: true, shiftKey: true });
  expect(chip).toHaveBeenCalledTimes(1);
});

it.each(INTERFACE_LAYOUT_IDS)("does not redraw the %s shell as messages arrive", async (layout) => {
  interfaceLayoutChoice.set(layout);
  const source = createStoreSource<AppState, never>({
    ...initialState, connected: true, hydrated: true, selectedId: "atlas", bots: [bot("atlas")],
  }, vi.fn());
  const renders = vi.fn();
  function Navigation() {
    renders();
    useShellNavigation();
    return null;
  }
  await act(async () => root.render(createElement(StoreSourceContext.Provider, { value: source }, createElement(Navigation))));
  renders.mockClear();
  for (let i = 0; i < 20; i++) {
    const current = source.getState();
    const selected = current.bots[0]!;
    const message = { id: String(i), text: "Hello", role: "bot" } as NonNullable<Bot["messages"]>[number];
    source.publish({ ...current, bots: [{ ...selected, messages: [...(selected.messages ?? []), message] }] });
    await act(async () => source.notify());
  }
  expect(renders).not.toHaveBeenCalled();
});

it("keeps Claude shortcuts beside a docked panel but stops at a dialog over it", async () => {
  await mount("claude");
  const fixture = document.createElement("div");
  fixture.innerHTML = `
    <aside role="dialog" class="app-docked-panel"></aside>
    <section data-recent-threads>
      <button data-sidebar-thread-row aria-current="page"></button>
      <button data-sidebar-thread-row></button>
    </section>`;
  container.append(fixture);
  const select = vi.fn();
  fixture.querySelectorAll("button")[1]!.onclick = select;
  const keys = async () => {
    await press("2", { metaKey: true });
    await press("]", { metaKey: true, shiftKey: true });
    await press("n", { metaKey: true });
  };
  dispatched.mockClear();
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  fixture.append(dialog);
  await keys();
  expect(select).not.toHaveBeenCalled();
  expect(dispatched).not.toHaveBeenCalledWith({ type: "newTask", botId: "atlas" });
  dialog.remove();
  await keys();
  expect.soft(select).toHaveBeenCalledTimes(2);
  expect(dispatched).toHaveBeenCalledWith({ type: "newTask", botId: "atlas" });
});

it.each(["hidden", "inert", "empty"])("falls back to bots when the Claude list is %s", async (mode) => {
  await mount("claude");
  const list = document.createElement("section");
  list.dataset.recentThreads = "";
  if (mode !== "empty") {
    list.setAttribute(mode, "");
    list.innerHTML = "<button data-sidebar-thread-row></button>";
  }
  container.append(list);
  await press("3", { metaKey: true });
  expect(state.selectedId).toBe("iris");
  await press("]", { metaKey: true, shiftKey: true });
  expect(state.selectedId).toBe("atlas");
});

it("numbers pinned, filed and recent conversations in DOM order in Claude", async () => {
  await mount("claude");
  const list = document.createElement("div");
  list.innerHTML = `
    <section data-places-pinned><button data-sidebar-thread-row>Pin</button></section>
    <section data-places-section><button data-sidebar-thread-row aria-current="page">Filed</button></section>
    <section data-recent-threads><button data-sidebar-thread-row>Recent</button></section>`;
  container.append(list);
  const clicked: string[] = [];
  list.querySelectorAll("button").forEach(row => {
    row.onclick = () => {
      list.querySelector("[aria-current]")?.removeAttribute("aria-current");
      row.setAttribute("aria-current", "page");
      clicked.push(row.textContent ?? "");
    };
  });
  await press("1", { metaKey: true });
  await press("]", { metaKey: true, shiftKey: true });
  await press("3", { metaKey: true });
  await press("Tab", { ctrlKey: true });
  expect(clicked).toEqual(["Pin", "Filed", "Recent", "Pin"]);
});
