import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ariaKeyShortcuts,
  SHORTCUT_GROUPS,
  shortcutForAriaKeys,
  shortcutGroupsFor,
  shouldOpenKeyboardShortcuts,
  shortcutKeysForPlatform,
  titleWithKeys,
} from "./keyboard-shortcuts";

describe("keyboard-shortcuts", () => {
  it("defines unique IDs and non-empty key lists for all shortcuts", () => {
    const ids = new Set<string>();

    for (const group of SHORTCUT_GROUPS) {
      expect(group.category.length).toBeGreaterThan(0);
      expect(group.items.length).toBeGreaterThan(0);

      for (const item of group.items) {
        expect(ids.has(item.id)).toBe(false);
        ids.add(item.id);

        expect(item.description.length).toBeGreaterThan(0);
        expect(item.macKeys.length).toBeGreaterThan(0);
        // Settings is the macOS app menu's ⌘, and has no chord elsewhere
        if (item.id !== "settings") expect(item.winKeys.length).toBeGreaterThan(0);
      }
    }
  });

  it("resolves correct keys for Mac and Windows", () => {
    const sampleItem = {
      id: "test",
      description: "Test shortcut",
      macKeys: ["⌘", "K"],
      winKeys: ["Ctrl", "K"],
    };

    expect(shortcutKeysForPlatform(sampleItem, true)).toEqual(["⌘", "K"]);
    expect(shortcutKeysForPlatform(sampleItem, false)).toEqual(["Ctrl", "K"]);
  });

  it("writes a row's keys for aria-keyshortcuts and reads them back (#11696)", () => {
    expect([ariaKeyShortcuts("toggle-sidebar", true), ariaKeyShortcuts("toggle-sidebar", false)]).toEqual(["Meta+B", "Control+B"]);
    expect([shortcutForAriaKeys("Meta+Shift+M", true), shortcutForAriaKeys("Control+Shift+M", false)]).toEqual(["⌘ ⇧ M", "Ctrl Shift M"]);
    // no chord on this platform, a chord the catalog does not hold, none at all
    expect([ariaKeyShortcuts("settings", false), shortcutForAriaKeys("S", true), shortcutForAriaKeys("", true), shortcutForAriaKeys(null, true)]).toEqual([undefined, null, null, null]);
  });

  it("orders the groups the reference's way, Essentials first (#4097)", () => {
    expect(SHORTCUT_GROUPS.map((group) => group.id)).toEqual(["essentials", "chat", "navigation", "panels", "window", "calls", "management"]);
    // the reference's Essentials: search, new bot, send, go to bot, sidebar, settings, keyboard shortcuts
    expect(SHORTCUT_GROUPS[0]!.items.map((item) => item.id)).toEqual(["command-palette", "search-everything", "new-bot", "send-message", "jump-bot", "toggle-sidebar", "settings", "shortcuts-cheat-sheet"]);
    expect(SHORTCUT_GROUPS[0]!.items.find((item) => item.id === "settings")).toMatchObject({ description: "Settings", macKeys: ["⌘", ","], winKeys: [] });
    // short labels, the precision in a grey hint
    const dictate = SHORTCUT_GROUPS.flatMap((group) => group.items).find((item) => item.id === "dictate")!;
    expect(dictate.description).toBe("Dictate");
    expect(dictate.hint).toBe("Again to stop");
  });

  it("lists the Live call chords", () => {
    const items = SHORTCUT_GROUPS.flatMap((group) => group.items);
    expect(items.find((item) => item.id === "live-call-mute")).toMatchObject({ macKeys: ["⌘", "⇧", "M"], winKeys: ["Ctrl", "Shift", "M"] });
    expect(items.find((item) => item.id === "live-call-hang-up")).toMatchObject({ macKeys: ["⌘", "⇧", "H"], winKeys: ["Ctrl", "Shift", "H"] });
  });

  it("draws the send and new-line rows from the send key choice", () => {
    const row = (groups: readonly typeof SHORTCUT_GROUPS[number][], id: string) => groups.flatMap((group) => group.items).find((item) => item.id === id)!;
    expect(shortcutGroupsFor("enter")).toBe(SHORTCUT_GROUPS);
    expect(row(SHORTCUT_GROUPS, "send-message")).toMatchObject({ macKeys: ["Return"], winKeys: ["Enter"] });
    expect(row(SHORTCUT_GROUPS, "new-line")).toMatchObject({ macKeys: ["⇧", "Return"], winKeys: ["Shift", "Enter"] });
    const shift = shortcutGroupsFor("shift-enter");
    expect(row(shift, "send-message")).toMatchObject({ macKeys: ["⇧", "Return"], winKeys: ["Shift", "Enter"] });
    expect(row(shift, "new-line")).toMatchObject({ macKeys: ["Return"], winKeys: ["Enter"] });
    const mod = shortcutGroupsFor("mod-enter");
    expect(row(mod, "send-message")).toMatchObject({ macKeys: ["⌘", "Return"], winKeys: ["Ctrl", "Enter"] });
    expect(row(mod, "new-line")).toMatchObject({ macKeys: ["Return"], winKeys: ["Enter"] });
    for (const groups of [shift, mod]) {
      expect(row(groups, "save-bulletin")).toBe(row(SHORTCUT_GROUPS, "save-bulletin"));
      expect(row(groups, "send-message").description).toBe("Send");
      expect(groups.map((group) => group.items.map((item) => item.id))).toEqual(SHORTCUT_GROUPS.map((group) => group.items.map((item) => item.id)));
    }
  });

  it("lists previous/next in handler order and excludes pointer gestures", () => {
    const items = SHORTCUT_GROUPS.flatMap((group) => group.items);
    const switchBot = items.find((item) => item.id === "switch-bot")!;
    expect(switchBot.macKeys.at(-1)).toBe("[ / ]");
    expect(switchBot.winKeys.at(-1)).toBe("[ / ]");
    expect(items.some((item) => [...item.macKeys, ...item.winKeys].includes("Double-click"))).toBe(false);
  });
});

describe("keyboard shortcut opening guard", () => {
  class Target extends EventTarget {
    constructor(readonly selector: string | null = null, readonly isContentEditable = false) { super(); }
    closest(selectors: string) { return this.selector && selectors.split(", ").includes(this.selector) ? this : null; }
  }
  const event = (key: string, overrides: Partial<KeyboardEvent> = {}) => ({
    key, target: new Target(), defaultPrevented: false, isComposing: false,
    metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...overrides,
  }) as KeyboardEvent;

  beforeEach(() => vi.stubGlobal("HTMLElement", Target));
  afterEach(() => vi.unstubAllGlobals());

  it("accepts help keys outside editing controls", () => {
    expect(shouldOpenKeyboardShortcuts(event("?", { shiftKey: true }))).toBe(true);
    expect(shouldOpenKeyboardShortcuts(event("/", { metaKey: true }))).toBe(true);
    expect(shouldOpenKeyboardShortcuts(event("/", { ctrlKey: true }))).toBe(true);
    expect(shouldOpenKeyboardShortcuts(event("/"))).toBe(false);
    expect(shouldOpenKeyboardShortcuts(event("k", { metaKey: true }))).toBe(false);
  });

  it.each(["input", "textarea", "select"])("opens from %s with the chord, never with the character", (selector) => {
    const target = new Target(selector);
    expect(shouldOpenKeyboardShortcuts(event("?", { target }))).toBe(false);
    expect(shouldOpenKeyboardShortcuts(event("/", { target, metaKey: true }))).toBe(true);
    expect(shouldOpenKeyboardShortcuts(event("/", { target, ctrlKey: true }))).toBe(true);
  });

  it.each(["dialog", "[role=dialog]"])("does not open from %s", (selector) => {
    const target = new Target(selector);
    expect(shouldOpenKeyboardShortcuts(event("?", { target }))).toBe(false);
    expect(shouldOpenKeyboardShortcuts(event("/", { target, metaKey: true }))).toBe(false);
    expect(shouldOpenKeyboardShortcuts(event("/", { target, ctrlKey: true }))).toBe(false);
  });

  it("respects editable ancestors, composition, handled events, and extra modifiers", () => {
    for (const overrides of [
      { isComposing: true },
      { defaultPrevented: true }, { altKey: true },
    ]) {
      expect(shouldOpenKeyboardShortcuts(event("?", overrides))).toBe(false);
      expect(shouldOpenKeyboardShortcuts(event("/", { metaKey: true, ...overrides }))).toBe(false);
    }
    const editable = new Target(null, true);
    expect(shouldOpenKeyboardShortcuts(event("?", { target: editable }))).toBe(false);
    expect(shouldOpenKeyboardShortcuts(event("/", { target: editable, metaKey: true }))).toBe(true);
    expect(shouldOpenKeyboardShortcuts(event("?", { ctrlKey: true }))).toBe(false);
    expect(shouldOpenKeyboardShortcuts(event("/", { metaKey: true, shiftKey: true }))).toBe(false);
  });
});

describe("the reference design's app-wide chords", () => {
  const press = (key: string, overrides: Partial<KeyboardEvent> = {}) => ({
    key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, defaultPrevented: false, ...overrides,
  });

  it("maps ⌘B, ⌘I, ⌘⇧F, ⌘L and ⌘⇧N on macOS, Ctrl on Windows and Linux", async () => {
    const { appShortcutFor } = await import("./keyboard-shortcuts");
    const cases = [
      ["b", false, "toggle-sidebar"],
      ["i", false, "focus-composer"],
      ["F", true, "search-everything"],
      ["l", false, "quote-selection"],
      ["N", true, "new-group"],
      ["B", true, "toggle-screen-panel"],
    ] as const;
    for (const [key, shiftKey, expected] of cases) {
      expect(appShortcutFor(press(key, { metaKey: true, shiftKey }), true)).toBe(expected);
      expect(appShortcutFor(press(key, { ctrlKey: true, shiftKey }), false)).toBe(expected);
      // the other platform's modifier is not the chord
      expect(appShortcutFor(press(key, { ctrlKey: true, shiftKey }), true)).toBeNull();
      expect(appShortcutFor(press(key, { metaKey: true, shiftKey }), false)).toBeNull();
    }
  });

  it("leaves the existing chords and everything else alone", async () => {
    const { appShortcutFor } = await import("./keyboard-shortcuts");
    // ⌘F finds in the conversation, ⌘N opens the compose picker, ⌘K the palette
    for (const key of ["f", "n", "k", "d", "1", "/"]) expect(appShortcutFor(press(key, { metaKey: true }), true)).toBeNull();
    // the shifted twins of the new unshifted chords are free
    for (const key of ["I", "L"]) expect(appShortcutFor(press(key, { metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(appShortcutFor(press("b"), true)).toBeNull();
    expect(appShortcutFor(press("b", { metaKey: true, altKey: true }), true)).toBeNull();
    expect(appShortcutFor(press("b", { metaKey: true, ctrlKey: true }), true)).toBeNull();
    expect(appShortcutFor(press("b", { metaKey: true, isComposing: true }), true)).toBeNull();
    expect(appShortcutFor(press("b", { metaKey: true, defaultPrevented: true }), true)).toBeNull();
  });

  it("lists every new chord on the cheat sheet, with no two rows on the same keys", () => {
    const items = SHORTCUT_GROUPS.flatMap((group) => group.items);
    const keysOf = (id: string) => items.find((item) => item.id === id)?.macKeys;
    expect(keysOf("toggle-sidebar")).toEqual(["⌘", "B"]);
    expect(keysOf("focus-composer")).toEqual(["⌘", "I"]);
    expect(keysOf("search-everything")).toEqual(["⌘", "⇧", "F"]);
    expect(keysOf("quote-selection")).toEqual(["⌘", "L"]);
    expect(keysOf("new-group")).toEqual(["⌘", "⇧", "N"]);
    expect(keysOf("toggle-screen-panel")).toEqual(["⌘", "⇧", "B"]);
    expect(keysOf("open-inbox")).toEqual(["⌘", "⇧", "E"]);
    expect(keysOf("open-notices")).toEqual(["⌘", "⇧", "Y"]);
    for (const platform of ["macKeys", "winKeys"] as const) {
      const chords = items.map((item) => item[platform].join("+"));
      expect(new Set(chords).size).toBe(chords.length);
    }
  });

  it("has a string for every row and group, in the keys the shortcuts window reads", async () => {
    const { en } = await import("@/locales");
    for (const group of SHORTCUT_GROUPS) {
      expect(Object.values(en)).toContain(group.category);
      for (const item of group.items) expect(item.description.startsWith("shortcuts.")).toBe(false);
    }
  });

  it("speaks the interface language", async () => {
    const { setLocale } = await import("./i18n");
    try {
      setLocale("fr");
      const items = SHORTCUT_GROUPS.flatMap((group) => group.items);
      expect(items.find((item) => item.id === "toggle-sidebar")?.description).toBe("Barre latérale");
      expect(items.find((item) => item.id === "toggle-sidebar")?.hint).toBe("Afficher ou masquer");
      expect(items.find((item) => item.id === "open-inbox")?.description).toBe("Boîte de réception");
      expect(items.find((item) => item.id === "open-notices")?.description).toBe("Avis");
      expect(SHORTCUT_GROUPS[0].category).toBe("L’essentiel");
      expect(SHORTCUT_GROUPS[1].category).toBe("Conversation");
      setLocale("en");
      expect(items.find((item) => item.id === "toggle-sidebar")?.description).toBe("Sidebar");
      expect(items.find((item) => item.id === "toggle-sidebar")?.hint).toBe("Show or hide");
      expect(items.find((item) => item.id === "open-inbox")?.description).toBe("Inbox");
      expect(items.find((item) => item.id === "open-notices")?.description).toBe("Notices");
      expect(SHORTCUT_GROUPS[1].category).toBe("Chat");
    } finally {
      setLocale("en");
    }
  });

  it("is wired where the action lives: the shell, the selection toolbar, and ⌘F leaves ⌘⇧F to search", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const shell = [
      read("../App.tsx"),
      read("../App.tsx-parts/useShellNavigation.ts"),
      read("../App.tsx-parts/ShellLayout.tsx"),
      read("../App.tsx-parts/useShellEffects.ts"),
    ].join("\n");
    expect(shell).toMatch(/chord === "toggle-sidebar"\) \{\s*e\.preventDefault\(\);\s*const dialog = document\.activeElement\?\.closest\('\[role="dialog"\], \[role="alertdialog"\]'\);\s*const covered = document\.querySelector\("dialog\[open\], \[aria-modal=true\]"\) !== null\s*\|\| \(dialog != null && !dialog\.matches\("\.app-docked-panel, \[data-panel-page\], \[data-dots-profile-card\], \[data-dots-work-card\]"\)\);\s*if \(!covered\) toggleSidebarCollapsed\(\);/);
    expect(shell).toMatch(/chord === "focus-composer"\) \{\s*if \(focusComposer\(\)\) e\.preventDefault\(\);/);
    // #8696: the chord calls openSearchChord, which opens the palette as
    // openCommandPalette did, or the bots search where the layout splits the
    // two search chords (src/lib/command-palette-open.test.ts).
    expect(shell).toMatch(/chord === "search-everything"\) \{\s*e\.preventDefault\(\);\s*openSearchChord\(\);/);
    expect(shell).toMatch(/chord === "new-group"\) \{\s*e\.preventDefault\(\);\s*setComposeGroup\(true\);\s*setComposeOpen\(true\);/);
    expect(shell).toContain('document.querySelector("dialog[open], [role=dialog]")');
    // The tray request no longer has a focus flag: answer keys are active as
    // soon as the tray opens, and the shortcut opens it through that request.
    expect(shell).toMatch(/panel === "open-inbox"\) \{\s*e\.preventDefault\(\);\s*toggleInboxTray\(\);/);
    expect(shell).not.toMatch(/InboxTray\(\s*\{[^)]*\bfocus\b/);
    expect(shell).toContain("focusNotices()");
    expect(read("../components/approvals/InboxTray.tsx")).toContain('role="region"');
    expect(shell).toContain('<ComposeToPicker key={composeGroup ? "group" : "browse"} startInGroup={composeGroup}');
    expect(read("../components/ComposeToPicker.tsx")).toContain('useState<ComposeMode>(startInGroup ? "group" : "browse")');
    expect(read("../components/CitationUI.tsx")).toMatch(/appShortcutFor\(event\) === "quote-selection"\) \{[\s\S]*?addRef\.current\(captured\.citation\);/);
    const chatFind = [
      read("../components/ChatView.tsx"),
      read("../components/ChatView.tsx-parts/useChatViewSession.ts"),
    ].join("\n");
    expect(chatFind).toContain('(event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "f")');
    expect(read("../components/GroupView.tsx")).toContain('(event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "f")');
  });
});

describe("inbox and notices shortcuts", () => {
  const press = (key: string, overrides: Partial<KeyboardEvent> & { code?: string; repeat?: boolean } = {}) => ({
    key, metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, isComposing: false, defaultPrevented: false, repeat: false, ...overrides,
  });
  const ready = { settingsOpen: false, dialogOpen: false, noticesAvailable: true, drawerOpen: false };

  it("opens the inbox and the notices on two different chords", async () => {
    const { appShortcutFor, openPanelShortcut } = await import("./keyboard-shortcuts");
    expect(appShortcutFor(press("E"), true)).toBe("open-inbox");
    expect(appShortcutFor(press("Y"), true)).toBe("open-notices");
    expect(appShortcutFor(press("e", { ctrlKey: true, metaKey: false }), false)).toBe("open-inbox");
    expect(appShortcutFor(press("y", { ctrlKey: true, metaKey: false }), false)).toBe("open-notices");
    expect(openPanelShortcut(press("E"), ready, true)).toBe("open-inbox");
    expect(openPanelShortcut(press("Y"), ready, true)).toBe("open-notices");
    expect(openPanelShortcut(press("E"), ready, true)).not.toBe("open-notices");
  });

  it("uses the physical key when the typed letter is not Latin", async () => {
    const { openPanelShortcut } = await import("./keyboard-shortcuts");
    expect(openPanelShortcut(press("ы", { code: "KeyE" }), ready, true)).toBe("open-inbox");
    expect(openPanelShortcut(press("ы", { code: "KeyY" }), ready, true)).toBe("open-notices");
    expect(openPanelShortcut(press("e", { code: "KeyY" }), ready, true)).toBe("open-inbox");
  });

  it("does nothing while settings or a dialog is open, while a key is held, or for notices when none are shown", async () => {
    const { openPanelShortcut } = await import("./keyboard-shortcuts");
    for (const state of [
      { ...ready, settingsOpen: true },
      { ...ready, dialogOpen: true },
    ]) {
      expect(openPanelShortcut(press("E"), state, true)).toBeNull();
      expect(openPanelShortcut(press("Y"), state, true)).toBeNull();
    }
    expect(openPanelShortcut(press("E", { repeat: true }), ready, true)).toBeNull();
    expect(openPanelShortcut(press("Y", { isComposing: true }), ready, true)).toBeNull();
    expect(openPanelShortcut(press("Y", { altKey: true }), ready, true)).toBeNull();
    expect(openPanelShortcut(press("E", { defaultPrevented: true }), ready, true)).toBeNull();
    expect(openPanelShortcut(press("Y"), { ...ready, noticesAvailable: false }, true)).toBeNull();
    expect(openPanelShortcut(press("E"), { ...ready, noticesAvailable: false }, true)).toBe("open-inbox");
    expect(openPanelShortcut(press("E"), { ...ready, drawerOpen: true }, true)).toBe("close-drawer");
    expect(openPanelShortcut(press("Y"), { ...ready, drawerOpen: true }, true)).toBe("close-drawer");
  });
});

describe("focusComposer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("puts the caret at the end of the composer's text, and says when there is none", async () => {
    const { focusComposer, COMPOSER_INPUT_SELECTOR } = await import("./composer-focus");
    const input = { value: "hello", disabled: false, focus: vi.fn(), setSelectionRange: vi.fn() };
    const querySelector = vi.fn(() => input);
    vi.stubGlobal("document", { querySelector });
    expect(focusComposer()).toBe(true);
    expect(querySelector).toHaveBeenCalledWith(COMPOSER_INPUT_SELECTOR);
    expect(input.focus).toHaveBeenCalled();
    expect(input.setSelectionRange).toHaveBeenCalledWith(5, 5);
    vi.stubGlobal("document", { querySelector: () => null });
    expect(focusComposer()).toBe(false);
  });
});

describe("a title that ends with its chord", () => {
  it.each([
    ["Search (⌘K)", "Search", ["⌘", "K"]],
    ["Search (Ctrl+K)", "Search", ["Ctrl", "K"]],
    ["Screen (⌘ ⇧ B)", "Screen", ["⌘", "⇧", "B"]],
    ["Close settings (Esc)", "Close settings", ["Esc"]],
    ["Zoom in (⌘+)", null, null],
    ["Report (PDF)", null, null],
    ["Inbox (3)", null, null],
    ["Draft (copy)", null, null],
    ["(⌘K)", null, null],
    ["New", null, null],
  ])("%s", (title, words, keys) => {
    expect(titleWithKeys(title)).toEqual(words ? { words, keys } : null);
  });
});
