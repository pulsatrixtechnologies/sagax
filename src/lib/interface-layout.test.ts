// @vitest-environment happy-dom
// Interface presets, lot D0 (M-20261217-036, #8296): the one new setting and
// the table that tells each slot of the window which look it wears in each
// layout. Sagax is the default and draws today's window, unchanged.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { USER_PREFERENCE_KEYS } from "../../shared/user-preferences";
import en from "../locales/en.json";
import {
  INTERFACE_LAYOUT_IDS,
  INTERFACE_LAYOUT_KEY,
  INTERFACE_LAYOUTS,
  interfaceLayoutChoice,
  messageBar,
  layoutOfferedOn,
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
// column, the plain empty conversation, the usage meter, the full width.
const SAGAX: Omit<InterfaceLayout, "id"> = {
  surfaces: "all",
  left: "bots",
  pinnedAs: "grid",
  top: "pill",
  panelIcon: "panel",
  // #8701: the model control opens on the modes and a model chosen stays in the conversation
  // #8694 added `voiceWithDraft` to every row: the voice conversation's button stays with a draft everywhere but the grok layout
  composer: { row: "stacked", voice: "menu", voiceWithDraft: "kept", model: "bar", modelMenu: "modes", modelChange: "here", note: false, placeholder: null, plus: "full" },
  lastReplyBar: "hover",
  pageCard: "preview",
  page: { opens: "stage", side: "left", header: "pill", tools: "menu" },
  panel: "column",
  empty: "plain",
  under: "meter",
  column: "full",
  // #8696: one palette behind both search chords, as before that issue
  search: "one",
  regionNotes: false,
  chords: "sagax",
};

describe("the interface layout setting (sagax.interfaceLayout.v1)", () => {
  it("offers the five layouts, Sagax first and by default", () => {
    expect(INTERFACE_LAYOUT_IDS).toEqual(["sagax", "claude", "grok", "duet", "dots"]);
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

  it("claude: places on the left, the title over the conversation, the one-line box with its note and the model under it, the page in the right pane", () => {
    expect(INTERFACE_LAYOUTS.claude).toEqual({
      ...SAGAX,
      id: "claude",
      quickEntry: true,
      left: "places",
      top: "breadcrumb",
      // #8701 (was voice "menu", plus "full"): the reference's box has the waves at its end start the
      // spoken conversation, a model control that lists models and opens a new conversation once a
      // message was sent, and a + menu of files, connections and the conversation's memory switch
      composer: { row: "inline", voice: "split", voiceWithDraft: "kept", model: "under", modelMenu: "models", modelChange: "newChat", note: true, placeholder: "composer.placeholder.reply", plus: "connections" },
      lastReplyBar: "beneath",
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
      pinnedAs: "rows",
      settingsChoices: "tiles",
      confirmActions: "equal",
      panelIcon: "gear",
      // #8693: the reference app picks the model itself, so this layout's box holds no model control
      // #8694: its reference shows the live voice control only while the box is empty; dictation stays with a draft
      composer: { ...SAGAX.composer, row: "inline", voice: "split", voiceWithDraft: "emptyOnly", model: "none", hideZeroContext: true },
      search: "split",
      // #8697: this layout wears the desktop chords its reference app publishes (src/lib/layout-chords.ts)
      chords: "grok",
    });
    // every other layout keeps the one palette
    for (const id of INTERFACE_LAYOUT_IDS) expect(INTERFACE_LAYOUTS[id].search).toBe(id === "grok" ? "split" : "one");
  });

  it("only grok keeps the voice conversation's button out of a box that holds a draft (#8694)", () => {
    for (const id of INTERFACE_LAYOUT_IDS) expect(INTERFACE_LAYOUTS[id].composer.voiceWithDraft, id).toBe(id === "grok" ? "emptyOnly" : "kept");
  });

  // #8717: dots joined grok, each with the list its own reference app publishes (was: grok alone)
  it("only grok, duet and dots wear another list of chords, each its own (#8697, #8717)", () => {
    for (const id of INTERFACE_LAYOUT_IDS) expect(INTERFACE_LAYOUTS[id].chords, id).toBe(id === "grok" || id === "dots" || id === "duet" ? id : "sagax");
  });

  it("duet: the bots in a drawer, three rounds on top, a centred column, the Message pill without a model, the + menu with Attach files alone (#8712), the tabs under it", () => {
    expect(INTERFACE_LAYOUTS.duet).toEqual({
      ...SAGAX,
      id: "duet",
      chords: "duet",
      // #8729: the phone layouts are offered on the phone viewport only
      surfaces: "phone",
      left: "drawer",
      top: "rounds",
      // #8710: the reference app offers no model catalog in its box (was "plus": the full picker in the + menu)
      composer: { row: "stacked", voice: "message", voiceWithDraft: "kept", model: "none", modelMenu: "modes", modelChange: "here", note: false, placeholder: "composer.placeholder.message", plus: "attachOnly" },
      under: "tabs",
      column: "centered",
    });
  });

  it("dots: the rail, the bot at the head of its thread, the profile card, a new bot's first screen", () => {
    expect(INTERFACE_LAYOUTS.dots).toEqual({
      ...SAGAX,
      id: "dots",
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

  it("the model is drawn in one place per layout, and only Claude writes the note under the box (D-20261217-024)", () => {
    for (const id of INTERFACE_LAYOUT_IDS) {
      const { model, note } = INTERFACE_LAYOUTS[id].composer;
      // #8693, #8710: "none" joined the places, for the two layouts whose reference app has no model control in the box
      expect(["bar", "under", "plus", "none"]).toContain(model);
      expect(note).toBe(id === "claude");
      expect(model === "under").toBe(id === "claude");
    }
  });

  it("only the grok and duet layouts keep the model out of the box; Sagax keeps it in the bar, Dots in the + menu (#8693, #8710)", () => {
    expect(Object.fromEntries(INTERFACE_LAYOUT_IDS.map((id) => [id, INTERFACE_LAYOUTS[id].composer.model]))).toEqual({
      sagax: "bar", claude: "under", grok: "none", duet: "none", dots: "plus",
    });
  });

  it("a layout's placeholder is a key of the English catalog", () => {
    for (const id of INTERFACE_LAYOUT_IDS) {
      const key = INTERFACE_LAYOUTS[id].composer.placeholder;
      if (key !== null) expect(Object.keys(en)).toContain(key);
    }
    expect((en as Record<string, string>)["composer.placeholder.message"]).toBe("Message");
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

describe("phone-only layouts wear the default on a desktop window (#8729, D-20261219-005)", () => {
  let host: HTMLDivElement | undefined;
  let root: Root | undefined;

  afterEach(() => {
    const previous = root;
    if (previous) act(() => previous.unmount());
    host?.remove();
    host = undefined;
    root = undefined;
    vi.unstubAllGlobals();
  });

  /** The window's width through matchMedia, the sidebar's own breakpoints. */
  function stubViewport(width: number) {
    vi.stubGlobal("matchMedia", (query: string) => {
      const min = Number(/(\d+)px/.exec(query)?.[1] ?? 0);
      return { matches: width >= min, media: query, addEventListener() {}, removeEventListener() {} };
    });
  }

  function mountAt(width: number) {
    const previous = root;
    if (previous) act(() => previous.unmount());
    stubViewport(width);
    host = document.createElement("div");
    document.body.append(host);
    const fresh = createRoot(host);
    root = fresh;
    act(() => fresh.render(createElement(Probe)));
  }

  function Probe() {
    const layout = useInterfaceLayout();
    return createElement("span", { "data-row": layout.composer.row }, layout.id);
  }

  it("defaults to compact, updates live and remembers the choice without changing presets", () => {
    mountAt(1280);
    const row = () => host!.querySelector("span")!.dataset.row;
    expect(row()).toBe("inline");
    act(() => messageBar.set("expanded"));
    expect(row()).toBe("stacked");
    expect(localStorage.getItem(messageBar.key)).toBe("expanded");
    mountAt(1280);
    expect(row()).toBe("stacked");
    act(() => messageBar.set("compact"));
    expect(row()).toBe("inline");
    for (const id of ["grok", "dots", "duet", "claude"] as const) {
      act(() => interfaceLayoutChoice.set(id));
      expect(row()).toBe(INTERFACE_LAYOUTS[id].composer.row);
    }
    localStorage.removeItem(messageBar.key);
  });

  it("only duet is phone-only, every other layout is offered everywhere", () => {
    for (const id of INTERFACE_LAYOUT_IDS) {
      expect(INTERFACE_LAYOUTS[id].surfaces, id).toBe(id === "duet" ? "phone" : "all");
      expect(layoutOfferedOn(id, "phone"), id).toBe(true);
      expect(layoutOfferedOn(id, "medium"), id).toBe(id !== "duet");
      expect(layoutOfferedOn(id, "wide"), id).toBe(id !== "duet");
    }
  });

  it("a person wearing duet sees the default layout on the desktop and duet on the phone, the stored choice untouched", () => {
    interfaceLayoutChoice.set("duet");
    mountAt(1280);
    expect(host!.querySelector("span")!.textContent).toBe("sagax");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("duet");
    mountAt(390);
    expect(host!.querySelector("span")!.textContent).toBe("duet");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("duet");
    mountAt(1280);
    expect(host!.querySelector("span")!.textContent).toBe("sagax");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("duet");
  });
});

describe("the shell reads the left slot", () => {
  it("ShellLayout takes `left` from the layout and marks the row it draws", () => {
    const shell = readFileSync(join(import.meta.dirname, "../App.tsx-parts/ShellLayout.tsx"), "utf8");
    expect(shell).toMatch(/const \{ left \} = useInterfaceLayout\(\);/);
    expect(shell).toMatch(/className="app-shell-row relative flex min-h-0 flex-1" data-layout-left=\{left\}/);
  });
});
