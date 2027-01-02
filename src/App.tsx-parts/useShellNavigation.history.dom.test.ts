// @vitest-environment happy-dom
// #9858: back and forward with Cmd/Ctrl+[ and ] over every conversation,
// thread and page visited, as in a browser. The events carry `code`, as a
// real keyboard's do.
import { act, createElement, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStoreDispatch } from "@/state/store-selector";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { historyTakesBack } from "@/lib/place-history";
import { SHOW_THREADS_KEY } from "@/lib/thread-preferences";
import { BotCatalogModal } from "@/components/bot-catalog/BotCatalogModal";
import { KeyboardShortcutsModal } from "@/components/KeyboardShortcutsModal";
import { InlineEditableText } from "@/components/bot-settings/InlineEditableText";
import { useShellNavigation } from "./useShellNavigation";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task = (threadId: string, more: Record<string, unknown> = {}) => ({ threadId, title: threadId, createdAt: 1, updatedAt: 2, ...more });
const bot = (id: string): Bot => ({
  id, threadId: `thread-${id}`, name: id, color: "green", notify: true, hidden: false, unread: false,
  busy: false, stalled: false, activity: "idle", messages: [], tasks: [task(`thread-${id}`), task(`second-${id}`), task(`third-${id}`)],
} as unknown as Bot);

let root: Root;
let container: HTMLDivElement;
let state: AppState;
let send: (action: Action) => void;

/** How each side panel is marked up: the docked bot, person and group panels,
 * and the Dots layout's card. All are dialogs that stand beside the page. */
const SIDE_PANELS: Array<[string, Record<string, string>]> = [
  ["the docked bot panel", { class: "app-docked-panel", role: "dialog" }],
  ["the Dots layout's card", { "data-dots-profile-card": "", role: "dialog" }],
];
let panelMarkup = SIDE_PANELS[0]![1];
/** The real Browse Bots window, mounted for one test. */
let browseBots = false;
/** The real Keyboard shortcuts window, mounted for one test. */
let shortcuts = false;
/** The bot panel's name field, open for one test. */
let nameField = false;
const nameSaves: Array<{ name: string; selected: string }> = [];

function Shell() {
  send = useStoreDispatch();
  useShellNavigation();
  return null;
}

function Harness() {
  const [current, apply] = useReducer(reducer, { ...initialState, connected: true, hydrated: true, selectedId: "atlas", bots: [bot("atlas"), bot("nova"), bot("iris")] } as AppState);
  state = current;
  const value = { state: current, dispatch: apply, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  // the side panel is on screen while the state says so, as in the app
  const panel = current.settingsOpen ? createElement("aside", panelMarkup) : null;
  const shown = current.bots.find((entry) => entry.id === current.selectedId);
  const name = nameField && shown ? createElement(InlineEditableText, {
    key: shown.id,
    value: shown.name,
    required: true,
    ariaLabel: "Edit name",
    onSave: (next: string) => {
      const selected = state.selectedId;
      nameSaves.push({ name: next, selected });
      send({ type: "updateBot", botId: selected, patch: { name: next } });
    },
  }) : null;
  return createElement(BotEditorStore, { value: value as never, children: [createElement(Shell, { key: "shell" }), createElement("div", { key: "panel" }, panel), name,
    browseBots && current.botCatalogOpen ? createElement(BotCatalogModal, { key: "catalog" }) : null,
    shortcuts ? createElement(KeyboardShortcutsModal, { key: "shortcuts", open: true, onClose: () => {} }) : null] });
}

async function mount(layout: InterfaceLayoutId) {
  interfaceLayoutChoice.set(layout);
  await act(async () => { root.render(createElement(Harness, { key: `${layout}-${Math.random()}` })); });
}

async function go(action: Action) {
  await act(async () => { send(action); });
}

/** A real keyboard's bracket: the key it types and the physical key. */
async function bracket(side: "[" | "]", mods: KeyboardEventInit = { metaKey: true }, target: HTMLElement = document.body) {
  const event = new KeyboardEvent("keydown", { key: side, code: side === "[" ? "BracketLeft" : "BracketRight", bubbles: true, cancelable: true, ...mods });
  await act(async () => { target.dispatchEvent(event); });
  return event.defaultPrevented;
}
const back = () => bracket("[");
const forward = () => bracket("]");

/** Where the window stands, in words. */
const at = () => state.personaEditor ? `profile of ${state.personaEditor.botId}`
  : state.activeView === "chat" ? state.selectedId
    : state.activeView === "apps" ? `apps ${state.pluginsPage ?? "catalog"}`
      : state.activeView === "projects" ? `projects ${state.projectsFocus?.projectId ?? "all"}`
        : ["code", "pages", "inbox"].includes(state.activeView) ? state.activeView
          : `view ${state.profileView.view}`;
const thread = () => {
  const shown = state.bots.find((entry) => entry.id === state.selectedId)!;
  return shown.switchingTo ?? shown.threadId;
};

beforeEach(() => {
  (window as unknown as { ogb?: unknown }).ogb = { platform: "darwin" };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  document.body.innerHTML = "";
  delete (window as unknown as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
  nameField = false;
  browseBots = false;
  shortcuts = false;
  nameSaves.length = 0;
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
  localStorage.removeItem(SHOW_THREADS_KEY);
  window.dispatchEvent(new StorageEvent("storage", { key: SHOW_THREADS_KEY }));
});

const others = INTERFACE_LAYOUT_IDS.filter((id) => id !== "grok");

describe.each(others)("back and forward in the %s layout", (layout) => {
  it("after A, B and C, back twice then forward once shows B", async () => {
    await mount(layout);
    await go({ type: "select", id: "nova" });
    await go({ type: "select", id: "iris" });
    expect(await back()).toBe(true);
    await back();
    expect(at()).toBe("atlas");
    expect(await forward()).toBe(true);
    expect(at()).toBe("nova");
  });

  it("answers Ctrl where the platform has no Cmd", async () => {
    (window as unknown as { ogb?: unknown }).ogb = { platform: "win32" };
    await mount(layout);
    await go({ type: "select", id: "nova" });
    expect(await bracket("[", { ctrlKey: true })).toBe(true);
    expect(at()).toBe("atlas");
  });

  it("walks the threads of one bot when threads are shown", async () => {
    localStorage.setItem(SHOW_THREADS_KEY, "1");
    window.dispatchEvent(new StorageEvent("storage", { key: SHOW_THREADS_KEY }));
    await mount(layout);
    await go({ type: "switchTask", botId: "atlas", threadId: "second-atlas" });
    await go({ type: "switchTask", botId: "atlas", threadId: "third-atlas" });
    await back();
    await back();
    expect(thread()).toBe("thread-atlas");
    await forward();
    expect(thread()).toBe("second-atlas");
    await forward();
    expect(thread()).toBe("third-atlas");
  });

  it("keeps what lies ahead while a step's thread is still on its way", async () => {
    localStorage.setItem(SHOW_THREADS_KEY, "1");
    window.dispatchEvent(new StorageEvent("storage", { key: SHOW_THREADS_KEY }));
    await mount(layout);
    await go({ type: "switchTask", botId: "atlas", threadId: "second-atlas" });
    await go({ type: "select", id: "nova" });
    await back();
    expect([at(), thread()]).toEqual(["atlas", "second-atlas"]);
    await back();
    expect([at(), thread()]).toEqual(["atlas", "thread-atlas"]);
    await forward();
    await forward();
    expect(at()).toBe("nova");
  });

  it.each<[string, Action, string]>([
    ["Connect apps", { type: "togglePlugins", open: true }, "apps catalog"],
    ["Providers in Connect apps", { type: "togglePlugins", open: true, page: "providers" }, "apps providers"],
    ["Memory", { type: "toggleMemoryManager", open: true }, "view memory"],
    ["a memory note", { type: "showProfile", view: "memory-note", noteId: "n1" }, "view memory-note"],
    ["Automations", { type: "showRoutines" }, "view routines"],
    ["Run logs", { type: "showRoutines", section: "logs" }, "view routines-logs"],
    ["Team map", { type: "showTeamMap" }, "view team-map"],
    ["Remote sessions", { type: "showRemoteSessions" }, "view remote-sessions"],
    ["Achievements", { type: "showAchievements" }, "view achievements"],
    ["My profile", { type: "showProfile" }, "view profile"],
    ["Published pages", { type: "showPublishedPages" }, "pages"],
    ["Projects", { type: "showProjects" }, "projects all"],
    ["one project", { type: "showProjects", botId: "nova", projectId: "p1" }, "projects p1"],
    ["Code", { type: "showCode" }, "code"],
    ["the Inbox page", { type: "showInbox" }, "inbox"],
    ["a bot's profile page", { type: "openPersonaEditor", botId: "atlas" }, "profile of atlas"],
  ])("comes back to %s and leaves it again", async (_name, open, name) => {
    await mount(layout);
    await go(open);
    const shown = at();
    if (open.type !== "showRemoteSessions") expect(shown).toBe(name);
    await go({ type: "select", id: "nova" });
    expect(at()).toBe("nova");
    await back();
    expect(at()).toBe(shown);
    await back();
    expect(at()).toBe("atlas");
    await forward();
    expect(at()).toBe(shown);
    await forward();
    expect(at()).toBe("nova");
  });

  it("skips a conversation that is gone", async () => {
    await mount(layout);
    await go({ type: "select", id: "nova" });
    await go({ type: "select", id: "iris" });
    await go({ type: "deleteBot", botId: "nova" });
    await back();
    expect(at()).toBe("atlas");
  });

  it("leaves back to Connect apps while it is open, whose own pages come first", async () => {
    await mount(layout);
    await go({ type: "select", id: "nova" });
    await go({ type: "togglePlugins", open: true });
    const panel = document.createElement("div");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("data-tour", "apps-panel");
    document.body.append(panel);
    expect(await back()).toBe(false);
    expect(at()).toBe("apps catalog");
    // the panel hands the key to the history when it has no page of its own
    const event = new KeyboardEvent("keydown", { key: "[", code: "BracketLeft", metaKey: true });
    await act(async () => { expect(historyTakesBack(event)).toBe(true); });
    expect(at()).toBe("nova");
    panel.remove();
    await forward();
    expect(at()).toBe("apps catalog");
  });

  it.each(SIDE_PANELS)("answers while %s is open beside the chat", async (_name, markup) => {
    panelMarkup = markup;
    await mount(layout);
    await go({ type: "select", id: "nova" });
    await go({ type: "toggleSettings", open: true });
    expect(await back()).toBe(true);
    expect(at()).toBe("atlas");
    expect(await forward()).toBe(true);
    expect(at()).toBe("nova");
  });

  it.each(SIDE_PANELS)("goes to a profile page opened from %s and back, both ways", async (_name, markup) => {
    panelMarkup = markup;
    await mount(layout);
    await go({ type: "select", id: "nova" });
    await go({ type: "toggleSettings", open: true });
    await go({ type: "openPersonaEditor", botId: "nova" });
    await back();
    expect([at(), state.settingsOpen]).toEqual(["nova", true]);
    await forward();
    expect(at()).toBe("profile of nova");
    await back();
    await back();
    expect(at()).toBe("atlas");
  });

  it.each(["data-panel-page", "data-bot-task-detail"])("answers on a page pushed inside the side panel (%s)", async (page) => {
    await mount(layout);
    await go({ type: "select", id: "nova" });
    document.body.insertAdjacentHTML("beforeend", `<aside class="app-docked-panel" role="dialog"><div ${page}="" role="dialog" aria-modal="false"></div></aside>`);
    await back();
    expect(at()).toBe("atlas");
  });

  it("waits under a window opened from the side panel", async () => {
    await mount(layout);
    await go({ type: "select", id: "nova" });
    document.body.insertAdjacentHTML("beforeend", `<aside class="app-docked-panel" role="dialog"><div role="dialog" aria-modal="true"></div></aside>`);
    await back();
    expect(at()).toBe("nova");
  });

  it("answers while a routine page is open in the side panel, even from its field", async () => {
    await mount(layout);
    await go({ type: "select", id: "nova" });
    document.body.insertAdjacentHTML("beforeend", `<aside class="app-docked-panel" role="dialog"><div data-routine-editor-presentation="panel" role="dialog" aria-modal="false"><input data-routine-editor-name value="Morning briefing" /></div></aside>`);
    const field = document.querySelector("[data-routine-editor-name]") as HTMLInputElement;
    field.focus();
    expect(await back()).toBe(true);
    expect(at()).toBe("atlas");
    expect(field.value).toBe("Morning briefing");
  });

  it("leaves an unsaved routine page where it is, so the typed text stays", async () => {
    await mount(layout);
    await go({ type: "select", id: "nova" });
    document.body.insertAdjacentHTML("beforeend", `<aside class="app-docked-panel" role="dialog"><div data-routine-editor-presentation="panel" role="dialog" aria-modal="false"><input data-routine-editor-name value="Draft title" /><span data-editor-dirty>Not saved</span></div></aside>`);
    // the key is consumed while the draft holds the page (the browser must
    // not go back and drop it), and the page itself does not move
    expect(await back()).toBe(true);
    expect(at()).toBe("nova");
    expect((document.querySelector("[data-routine-editor-name]") as HTMLInputElement).value).toBe("Draft title");
  });

  it("saves a name being typed before the step, as leaving the field does", async () => {
    nameField = true;
    await mount(layout);
    await go({ type: "select", id: "nova" });
    const button = document.querySelector("[data-inline-edit=text]") as HTMLButtonElement;
    await act(async () => { button.click(); });
    const input = document.querySelector("[data-inline-edit=input]") as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, "North");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(await back()).toBe(true);
    expect(nameSaves).toEqual([{ name: "North", selected: "nova" }]);
    expect(state.bots.find((entry) => entry.id === "nova")?.name).toBe("North");
    expect(at()).toBe("atlas");
  });
});

describe("back and forward in the grok layout", () => {
  it("keeps its own history of conversations: pages and threads are not in it", async () => {
    await mount("grok");
    await go({ type: "select", id: "nova" });
    await go({ type: "showPublishedPages" });
    await go({ type: "select", id: "iris" });
    await back();
    expect(at()).toBe("nova");
    await back();
    expect(at()).toBe("atlas");
  });

  it("consumes both keys, and stays, with the bot panel open beside the chat", async () => {
    panelMarkup = SIDE_PANELS[0]![1];
    await mount("grok");
    await go({ type: "select", id: "nova" });
    await go({ type: "toggleSettings", open: true });
    expect(document.querySelector(".app-docked-panel")).not.toBeNull();
    expect([await back(), at()]).toEqual([true, "nova"]);
    expect([await forward(), at()]).toEqual([true, "nova"]);
    expect(state.settingsOpen).toBe(true);
  });
});

// #10559: the web version must not go back in the browser's own history
// behind a window
describe.each(INTERFACE_LAYOUT_IDS)("back and forward under a window in the %s layout", (layout) => {
  const windows: Array<[string, () => Promise<void> | void]> = [
    ["Settings", () => go({ type: "toggleAppSettings", open: true })],
    ["a dialog (the palette, an image)", () => document.body.insertAdjacentHTML("beforeend", `<div role="dialog" aria-modal="true"></div>`)],
    ["an alert", () => document.body.insertAdjacentHTML("beforeend", `<div role="alertdialog"></div>`)],
  ];
  it.each(windows)("consumes both keys and nothing moves: %s", async (_name, open) => {
    await mount(layout);
    await go({ type: "select", id: "nova" });
    await open();
    expect([await back(), at()]).toEqual([true, "nova"]);
    expect([await forward(), at()]).toEqual([true, "nova"]);
  });

  it("consumes both keys in the Keyboard shortcuts window, which stops every key", async () => {
    shortcuts = true;
    await mount(layout);
    await go({ type: "select", id: "nova" });
    const inside = document.querySelector<HTMLElement>("dialog[open] [data-shortcut-columns]")!;
    expect([await bracket("[", { metaKey: true }, inside), at()]).toEqual([true, "nova"]);
    expect([await bracket("]", { metaKey: true }, inside), at()]).toEqual([true, "nova"]);
    // only those: the next key keeps its own way
    expect(await bracket("[", {}, inside)).toBe(false);
  });

  it("moves again once the window is closed", async () => {
    await mount(layout);
    await go({ type: "select", id: "nova" });
    await go({ type: "toggleAppSettings", open: true });
    await back();
    await go({ type: "toggleAppSettings", open: false });
    expect([await back(), at()]).toEqual([true, "atlas"]);
  });

  it("leaves every other key alone", async () => {
    await mount(layout);
    await go({ type: "toggleAppSettings", open: true });
    await back();
    expect(await bracket("[", {})).toBe(false);
    expect(await bracket("[", { metaKey: true, altKey: true })).toBe(false);
  });

  it("lets Browse Bots step back from a bot's page first", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    browseBots = true;
    await mount(layout);
    await go({ type: "openBotCatalog" });
    const home = () => document.querySelector("[data-bot-catalog-home]") !== null;
    await act(async () => { Array.from(document.querySelectorAll<HTMLElement>("[data-bot-catalog-home] button")).find((button) => button.textContent?.includes("Scout"))!.click(); });
    expect(home()).toBe(false);
    expect(await back()).toBe(true);
    expect(home()).toBe(true);
    // nothing to step back from on the list: consumed, and the window stays
    expect(await back()).toBe(true);
    expect(await forward()).toBe(true);
    expect([home(), state.botCatalogOpen, at()]).toEqual([true, true, "atlas"]);
  });
});
