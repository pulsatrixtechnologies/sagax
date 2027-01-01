// @vitest-environment happy-dom
// Interface presets, lot D0 (M-20261217-036, #8296): the one new setting and
// the table that tells each slot of the window which look it wears in each
// layout. Sagax is the default and draws today's window, unchanged.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { USER_PREFERENCE_KEYS } from "../../shared/user-preferences";
import en from "../locales/en.json";
import {
  INTERFACE_LAYOUT_IDS,
  INTERFACE_LAYOUT_KEY,
  INTERFACE_LAYOUTS,
  interfaceLayoutChoice,
  messageBar,
  type InterfaceLayout,
  useInterfaceLayout,
} from "./interface-layout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
});

// Today's window, slot by slot: the bots sidebar with its grid of pinned
// tiles, the centred pill and its panel icon, the two-row composer with one
// voice button and its menu and the model chip in the bar, the last reply's
// actions on hover, the page card with its preview, a page that covers the
// conversation (the chat on the right when it is beside), the bot panel as a
// column, the plain empty conversation.
const SAGAX: Omit<InterfaceLayout, "id"> = {
  left: "bots",
  pinnedAs: "grid",
  top: "pill",
  panelIcon: "panel",
  // #8701: the model control opens on the modes and a model chosen stays in the conversation
  // #8694 added `voiceWithDraft` to every row: the voice conversation's button stays with a draft everywhere but the grok layout
  composer: { row: "stacked", voice: "menu", voiceWithDraft: "kept", model: "bar", modelMenu: "modes", modelChange: "here", meter: "one", note: false, placeholder: null, plus: "full" },
  lastReplyBar: "hover",
  runEnd: "rest",
  pageCard: "preview",
  page: { opens: "stage", side: "left", header: "pill", tools: "menu" },
  panel: "column",
  empty: "plain",
  // #8696: one palette behind both search chords, as before that issue
  richBlockTools: "always",
  search: "one",
  regionNotes: false,
  chords: "sagax",
};

describe("the interface layout setting (sagax.interfaceLayout.v1)", () => {
  it("offers the four layouts, Sagax first and by default", () => {
    expect(INTERFACE_LAYOUT_IDS).toEqual(["sagax", "claude", "grok", "dots"]);
    expect(INTERFACE_LAYOUT_KEY).toBe("sagax.interfaceLayout.v1");
    expect(interfaceLayoutChoice.get()).toBe("sagax");
  });

  it("keeps the person's choice and reads an unknown value as Sagax", () => {
    interfaceLayoutChoice.set("claude");
    expect(interfaceLayoutChoice.get()).toBe("claude");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("claude");
    interfaceLayoutChoice.set("nope" as never);
    expect(interfaceLayoutChoice.get()).toBe("claude");
    localStorage.setItem(INTERFACE_LAYOUT_KEY, "unknown-layout");
    expect(interfaceLayoutChoice.get()).toBe("sagax");
  });

  it("follows the person to every device: the key is one of the synced preferences", () => {
    expect(USER_PREFERENCE_KEYS).toContain(INTERFACE_LAYOUT_KEY);
  });
});

describe("the table: each layout gives every slot its look (plan section 3)", () => {
  it("has one row per layout, under its own id", () => {
    expect(Object.keys(INTERFACE_LAYOUTS)).toEqual([...INTERFACE_LAYOUT_IDS]);
    for (const id of INTERFACE_LAYOUT_IDS) expect(INTERFACE_LAYOUTS[id].id).toBe(id);
  });

  it("sagax draws today's window", () => {
    expect(INTERFACE_LAYOUTS.sagax).toEqual({ id: "sagax", ...SAGAX });
  });

  it("claude: places on the left, the title over the conversation, replies on the page, the one-line box with who answers and the model under it, the page in the right pane", () => {
    expect(INTERFACE_LAYOUTS.claude).toEqual({
      ...SAGAX,
      id: "claude",
      jumpToLatest: "round",
      runEnd: "hover",
      quickEntry: true,
      left: "places",
      top: "breadcrumb",
      // #8701 (was voice "menu", plus "full"): the reference's box has the waves at its end start the
      // spoken conversation, a model control that lists models and opens a new conversation once a
      // message was sent, and a + menu of files, connections and the conversation's memory switch
      composer: { row: "inline", voice: "split", voiceWithDraft: "kept", model: "under", modelMenu: "models", modelChange: "newChat", meter: "two", hideZeroContext: true, note: false, context: true, placeholder: "composer.placeholder.reply", plus: "connections" },
      lastReplyBar: "beneath",
      // #10941: measured on the reference app's window; each conversation of its list opens on its own
      repliesOnPage: true,
      readingPx: 750,
      leftPx: 320,
      homePages: true,
      ownConversations: true,
      search: "typed",
      toolPages: true,
      pageCard: "file",
      page: { opens: "beside", side: "right", header: "tab", tools: "menu" },
      empty: "greeting",
    });
  });

  // #8696 added `search: "split"` to this row: ⌘K and ⌘⇧F open two searches.
  it("grok: Sagax with the gear on the panel button, the other pinned bots as rows, the voice as two buttons and the two searches", () => {
    expect(INTERFACE_LAYOUTS.grok).toEqual({
      ...SAGAX,
      id: "grok",
      projectPages: "conversation",
      questionBubble: true,
      runEnd: "hover",
      pinnedAs: "rows",
      settingsChoices: "rows",
      confirmActions: "equal",
      // #9889: the floating approval is one compact line
      floatingApproval: "line",
      // #9901: a neutral round button brings the latest message back
      jumpToLatest: "round",
      // #9901: name and date rows, repeated calls counted, a room's mascot beside the bubble, no trophy in the footer
      conversationRows: "nameDate",
      repeatedCalls: "counted",
      roomSpeaker: "beside",
      footerPoints: "words",
      panelIcon: "gear",
      // #8693: the reference app picks the model itself, so this layout's box holds no model control
      // #8694: its reference shows the live voice control only while the box is empty; dictation stays with a draft
      composer: { ...SAGAX.composer, row: "inline", voice: "split", voiceWithDraft: "emptyOnly", model: "none", hideZeroContext: true },
      richBlockTools: "reveal",
      search: "split",
      routineList: "compact",
      // #8697: this layout wears the desktop chords its reference app publishes (src/lib/layout-chords.ts)
      chords: "grok",
    });
    // Claude lists the kinds of things as tabs (#10941); the others keep the one palette
    for (const id of INTERFACE_LAYOUT_IDS) expect(INTERFACE_LAYOUTS[id].search).toBe(id === "grok" ? "split" : id === "claude" ? "typed" : "one");
  });

  it("only grok keeps the voice conversation's button out of a box that holds a draft (#8694)", () => {
    for (const id of INTERFACE_LAYOUT_IDS) expect(INTERFACE_LAYOUTS[id].composer.voiceWithDraft, id).toBe(id === "grok" ? "emptyOnly" : "kept");
  });

  // #8717: dots joined grok, each with the list its own reference app publishes (was: grok alone)
  it("only grok and dots wear another list of chords, each its own (#8697, #8717)", () => {
    for (const id of INTERFACE_LAYOUT_IDS) expect(INTERFACE_LAYOUTS[id].chords, id).toBe(id === "grok" || id === "dots" ? id : "sagax");
  });

  it("dots: the rail, the bot at the head of its thread, the profile card, a new bot's first screen", () => {
    expect(INTERFACE_LAYOUTS.dots).toEqual({
      ...SAGAX,
      id: "dots",
      runEnd: "hover",
      left: "rail",
      top: "threadHead",
      // lot D5b (#8353): Dots calls from its top bar, so its box keeps the mic alone (the call drawn once)
      composer: { ...SAGAX.composer, voice: "bar", model: "plus" },
      panel: "card",
      empty: "meet",
      regionNotes: true,
      // #8717: this layout wears the desktop chords published for the app that hosts its conversation (src/lib/layout-chords.ts)
      chords: "dots",
    });
  });

  it("the model is drawn in one place per layout, and only Claude names who answers under the box, the note its tooltip (D-20261217-024, #10941)", () => {
    for (const id of INTERFACE_LAYOUT_IDS) {
      const { model, note, context } = INTERFACE_LAYOUTS[id].composer;
      // #8693, #8710: "none" joined the places, for the layout whose reference app has no model control in the box
      expect(["bar", "under", "plus", "none"]).toContain(model);
      expect(note).toBe(false);
      expect(context === true).toBe(id === "claude");
      expect(model === "under").toBe(id === "claude");
    }
  });

  it("only the grok layout keeps the model out of the box; Sagax keeps it in the bar, Dots in the + menu (#8693, #8710)", () => {
    expect(Object.fromEntries(INTERFACE_LAYOUT_IDS.map((id) => [id, INTERFACE_LAYOUTS[id].composer.model]))).toEqual({
      sagax: "bar", claude: "under", grok: "none", dots: "plus",
    });
  });

  it("a layout's placeholder is a key of the English catalog", () => {
    for (const id of INTERFACE_LAYOUT_IDS) {
      const key = INTERFACE_LAYOUTS[id].composer.placeholder;
      if (key !== null) expect(Object.keys(en)).toContain(key);
    }
  });
});

describe("useInterfaceLayout", () => {
  let host: HTMLDivElement;
  let root: Root;
  function Probe() {
    const layout = useInterfaceLayout();
    return createElement("span", { "data-left": layout.left, "data-top": layout.top }, layout.id);
  }

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("gives the chosen layout's row and follows a change at once", () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(createElement(Probe)));
    const probe = () => host.querySelector("span")!;
    expect(probe().textContent).toBe("sagax");
    expect(probe().dataset.left).toBe("bots");
    act(() => interfaceLayoutChoice.set("dots"));
    expect(probe().textContent).toBe("dots");
    expect(probe().dataset.left).toBe("rail");
    expect(probe().dataset.top).toBe("threadHead");
  });
});

describe("the message bar preference", () => {
  let host: HTMLDivElement;
  let root: Root;

  function Probe() {
    const layout = useInterfaceLayout();
    return createElement("span", { "data-row": layout.composer.row, "data-model": layout.composer.model }, layout.id);
  }
  function mount() {
    host = document.createElement("div");
    root = createRoot(host);
    act(() => root.render(createElement(Probe)));
  }
  afterEach(() => act(() => root.unmount()));

  it("defaults to compact, updates live and remembers the choice without changing presets", () => {
    mount();
    const row = () => host.querySelector("span")!.dataset.row;
    const model = () => host.querySelector("span")!.dataset.model;
    expect(row()).toBe("inline");
    // #10143: neither bar moves the model out of its row
    expect(model()).toBe("bar");
    act(() => messageBar.set("expanded"));
    expect(row()).toBe("stacked");
    expect(model()).toBe("bar");
    expect(localStorage.getItem(messageBar.key)).toBe("expanded");
    act(() => root.unmount());
    mount();
    expect(row()).toBe("stacked");
    act(() => messageBar.set("compact"));
    expect(row()).toBe("inline");
    for (const id of ["grok", "dots", "claude"] as const) {
      act(() => interfaceLayoutChoice.set(id));
      expect(row()).toBe(INTERFACE_LAYOUTS[id].composer.row);
    }
    localStorage.removeItem(messageBar.key);
  });
});

describe("the shell reads the left slot", () => {
  it("ShellLayout takes `left` from the layout and marks the row it draws", () => {
    const shell = readFileSync(join(import.meta.dirname, "../App.tsx-parts/ShellLayout.tsx"), "utf8");
    expect(shell).toMatch(/const \{ left \} = useInterfaceLayout\(\);/);
    expect(shell).toMatch(/className="app-shell-row relative flex min-h-0 flex-1" data-layout-left=\{left\}/);
  });
});
