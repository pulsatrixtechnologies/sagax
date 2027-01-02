// @vitest-environment happy-dom
// #8697: the grok layout wears the desktop chords that app
// publishes (its help page's keyboard shortcuts, read 2026-12-19). Every
// other layout keeps Sagax's own catalog and keys, row by row.
// #8717: the dots layout wears the list published for the app that hosts
// its conversation, the same way; grok and the three others keep theirs.
import { afterEach, describe, expect, it } from "vitest";

import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, INTERFACE_LAYOUTS, interfaceLayoutChoice } from "./interface-layout";
import { SHORTCUT_GROUPS, shortcutGroupsFor, type ShortcutGroup } from "./keyboard-shortcuts";
import { activeChords, claudeControlAriaKeys, dotsChordFor, dotsFindStep, dotsSecondChordFor, grokChordFor, isClaudeModelChord, isOwnSwitchBotChord, shortcutGroupsForChords, tipChordFor } from "./layout-chords";
import { SEND_KEYS } from "./send-key";

afterEach(() => {
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
});

// #8717: dots wears its own list too, so the others are the layouts on Sagax's own catalog (was: all but grok)
const others = INTERFACE_LAYOUT_IDS.filter((id) => id === "sagax");
const row = (groups: readonly ShortcutGroup[], id: string) => groups.flatMap((group) => group.items).find((item) => item.id === id);
const ids = (groups: readonly ShortcutGroup[], group: string) => groups.find((entry) => entry.id === group)!.items.map((item) => item.id);
const press = (key: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>> = {}, code?: string) =>
  ({ key, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, defaultPrevented: false, ...mods });

describe("the chords slot", () => {
  it("is the reference app's published list in that layout only", () => {
    expect(INTERFACE_LAYOUTS.grok.chords).toBe("grok");
    expect(INTERFACE_LAYOUTS.dots.chords).toBe("dots");
    expect(others).toEqual(["sagax"]);
    expect(INTERFACE_LAYOUTS.claude.chords).toBe("claude");
    for (const id of others) expect(INTERFACE_LAYOUTS[id].chords, id).toBe("sagax");
  });

  it("follows the layout the person wears", () => {
    expect(activeChords()).toBe("sagax");
    interfaceLayoutChoice.set("grok");
    expect(activeChords()).toBe("grok");
    interfaceLayoutChoice.set("dots");
    expect(activeChords()).toBe("dots");
    interfaceLayoutChoice.set("claude");
    expect(activeChords()).toBe("claude");
  });
});

describe("the shortcuts catalog of the grok layout", () => {
  const grok = shortcutGroupsForChords("enter", "grok");

  it("changes bot with Alt+Up and Alt+Down", () => {
    expect(row(grok, "switch-bot")).toMatchObject({ macKeys: ["⌥", "↑ / ↓"], winKeys: ["Alt", "↑ / ↓"] });
    expect(row(grok, "switch-bot")!.alt).toEqual({ macKeys: ["⌥", "← / →"], winKeys: ["Alt", "← / →"] });
  });

  it("cycles bots with Control+Tab and Control+Shift+Tab, Control on macOS too", () => {
    expect(row(grok, "cycle-bots")).toMatchObject({
      description: "Cycle bots",
      macKeys: ["⌃", "Tab"], winKeys: ["Ctrl", "Tab"],
      alt: { macKeys: ["⌃", "⇧", "Tab"], winKeys: ["Ctrl", "Shift", "Tab"] },
    });
  });

  it("goes back and forward in the visit history with Cmd/Ctrl+[ and ]", () => {
    expect(row(grok, "visit-history")).toMatchObject({ description: "Back / forward", hint: "Visited chats", macKeys: ["⌘", "[ / ]"], winKeys: ["Ctrl", "[ / ]"] });
    expect(ids(grok, "navigation")).toEqual(["switch-bot", "cycle-bots", "visit-history", "new-group"]);
  });

  it("opens the bot panel with Cmd+Shift+I or Cmd+Option+B on macOS, Ctrl+Alt+B elsewhere", () => {
    expect(row(grok, "conversation-details")).toMatchObject({
      description: "Bot panel",
      macKeys: ["⌘", "⇧", "I"], winKeys: ["Ctrl", "Alt", "B"],
      alt: { macKeys: ["⌘", "⌥", "B"], winKeys: [] },
    });
  });

  it("sends with Enter in the message box, or Cmd/Ctrl+Enter from anywhere", () => {
    expect(row(grok, "send-message")).toMatchObject({ macKeys: ["Return"], winKeys: ["Enter"], alt: { macKeys: ["⌘", "Return"], winKeys: ["Ctrl", "Enter"] } });
    expect(row(shortcutGroupsForChords("shift-enter", "grok"), "send-message")).toMatchObject({ macKeys: ["⇧", "Return"], alt: { macKeys: ["⌘", "Return"] } });
    // the chosen send key is already Cmd/Ctrl+Enter: one chord, not twice the same
    const mod = row(shortcutGroupsForChords("mod-enter", "grok"), "send-message")!;
    expect(mod).toMatchObject({ macKeys: ["⌘", "Return"], winKeys: ["Ctrl", "Enter"] });
    expect(mod.alt).toBeUndefined();
  });

  it("opens Connections with Cmd/Ctrl+Shift+M or W, which no longer mutes a call", () => {
    expect(row(grok, "connect-apps")).toMatchObject({ description: "Connections", macKeys: ["⌘", "⇧", "M / W"], winKeys: ["Ctrl", "Shift", "M / W"] });
    expect(row(grok, "live-call-mute")).toBeUndefined();
    expect(ids(grok, "calls")).toEqual(["live-call-hang-up"]);
    expect(ids(grok, "panels")).toEqual(["toggle-screen-panel", "open-inbox", "open-notices", "conversation-details", "connect-apps", "close-panel"]);
  });

  it("opens Settings with Cmd/Ctrl+Comma on every platform", () => {
    expect(row(grok, "settings")).toMatchObject({ macKeys: ["⌘", ","], winKeys: ["Ctrl", ","] });
  });

  it("no longer moves a section with Alt+Up and Alt+Down", () => {
    expect(row(grok, "reorder-section")).toBeUndefined();
    expect(ids(grok, "management")).toEqual(["save-bulletin"]);
  });

  it("leaves every other row as Sagax has it", () => {
    // back / forward keeps the hint of a history that holds chats alone
    const touched = new Set(["switch-bot", "send-message", "settings", "live-call-mute", "reorder-section", "visit-history"]);
    for (const item of SHORTCUT_GROUPS.flatMap((group) => group.items)) {
      if (touched.has(item.id)) continue;
      expect(row(grok, item.id), item.id).toBe(item);
    }
    expect(grok.map((group) => group.id)).toEqual(SHORTCUT_GROUPS.map((group) => group.id));
  });
});

describe.each(others)("the shortcuts catalog of the %s layout", (id) => {
  const chords = INTERFACE_LAYOUTS[id].chords;

  it.each(SEND_KEYS)("is Sagax's own catalog, row for row (send key %s)", (sendKey) => {
    expect(shortcutGroupsForChords(sendKey, chords)).toStrictEqual(shortcutGroupsFor(sendKey));
    // Enter is the catalog itself, the same object
    if (sendKey === "enter") expect(shortcutGroupsForChords(sendKey, chords)).toBe(SHORTCUT_GROUPS);
  });

  // one line per chord the grok layout touches
  it("keeps its own keys for each chord the grok layout changes", () => {
    const groups = shortcutGroupsForChords("enter", chords);
    expect(row(groups, "switch-bot")).toMatchObject({ macKeys: ["⌘", "⇧", "[ / ]"], winKeys: ["Ctrl", "Shift", "[ / ]"] });
    expect(row(groups, "reorder-section")).toMatchObject({ macKeys: ["⌥", "↑ / ↓"], winKeys: ["Alt", "↑ / ↓"] });
    expect(row(groups, "live-call-mute")).toMatchObject({ macKeys: ["⌘", "⇧", "M"], winKeys: ["Ctrl", "Shift", "M"] });
    expect(row(groups, "send-message")).toMatchObject({ macKeys: ["Return"], winKeys: ["Enter"] });
    expect(row(groups, "send-message")!.alt).toBeUndefined();
    expect(row(groups, "settings")).toMatchObject({ macKeys: ["⌘", ","], winKeys: [] });
    for (const added of ["cycle-bots", "conversation-details", "connect-apps"]) expect(row(groups, added), added).toBeUndefined();
    // back and forward through chats and pages (#9858), under Previous / next bot
    expect(row(groups, "visit-history")).toMatchObject({ hint: "Chats and pages", macKeys: ["⌘", "[ / ]"], winKeys: ["Ctrl", "[ / ]"] });
    expect(ids(groups, "navigation")).toEqual(["switch-bot", "visit-history", "new-group"]);
  });

  // one line per chord the dots layout touches (#8717)
  it("keeps its own keys for each chord the dots layout changes", () => {
    const groups = shortcutGroupsForChords("enter", chords);
    expect(row(groups, "search-everything")).toMatchObject({ macKeys: ["⌘", "⇧", "F"], winKeys: ["Ctrl", "Shift", "F"] });
    expect(row(groups, "quote-selection")).toMatchObject({ description: "Quote selection", macKeys: ["⌘", "L"], winKeys: ["Ctrl", "L"] });
    expect(row(groups, "edit-last-message")).toMatchObject({ description: "Edit last message", macKeys: ["↑"], winKeys: ["↑"] });
    expect(row(groups, "new-group")).toMatchObject({ description: "New group", macKeys: ["⌘", "⇧", "N"], winKeys: ["Ctrl", "Shift", "N"] });
    expect(row(groups, "find-conversation")).toMatchObject({ macKeys: ["⌘", "F"], winKeys: ["Ctrl", "F"] });
    expect(ids(groups, "calls")).toEqual(["live-call-mute", "live-call-hang-up"]);
    for (const added of ["find-next", "browser-address", "restore-prompt", "private-chat", "pin-chat", "rename-chat", "archive-chat", "mark-unread", "start-voice"]) expect(row(groups, added), added).toBeUndefined();
  });

  it("is what the person's layout gives when no chords are passed", () => {
    interfaceLayoutChoice.set(id);
    // dots is not in this block; its sheet's two second chords (#8800) are
    // checked row by row below, for every layout
    expect(shortcutGroupsForChords("enter")).toBe(SHORTCUT_GROUPS);
  });
});

// #8800: the reference's second chords for the command menu and a new chat
// answer and list in the Dots layout alone; every other layout keeps the
// chords it had before #8733.
describe.each(INTERFACE_LAYOUT_IDS)("the reference's second chords in the %s layout", (id) => {
  const wears = id === "dots";

  it("answers Cmd/Ctrl+Shift+P and Cmd/Ctrl+Shift+O only there", () => {
    interfaceLayoutChoice.set(id);
    for (const [mac, mod, other] of [[true, "metaKey", "ctrlKey"], [false, "ctrlKey", "metaKey"]] as const) {
      expect(dotsSecondChordFor(press("P", { [mod]: true, shiftKey: true }), mac)).toBe(wears ? "command-palette" : null);
      expect(dotsSecondChordFor(press("O", { [mod]: true, shiftKey: true }), mac)).toBe(wears ? "new-bot" : null);
      // the other platform's modifier is not the chord, and Shift is required
      expect(dotsSecondChordFor(press("P", { [other]: true, shiftKey: true }), mac)).toBeNull();
      expect(dotsSecondChordFor(press("P", { [mod]: true }), mac)).toBeNull();
    }
  });

  it("lists the second chord on the two rows only there", () => {
    interfaceLayoutChoice.set(id);
    const groups = shortcutGroupsForChords("enter");
    expect(row(groups, "command-palette")?.macKeys).toEqual(wears ? ["⌘", "K / ⌘", "⇧", "P"] : ["⌘", "K"]);
    expect(row(groups, "command-palette")?.winKeys).toEqual(wears ? ["Ctrl", "K / Ctrl", "Shift", "P"] : ["Ctrl", "K"]);
    expect(row(groups, "new-bot")?.macKeys).toEqual(wears ? ["⌘", "N / ⌘", "⇧", "O"] : ["⌘", "N"]);
    expect(row(groups, "new-bot")?.winKeys).toEqual(wears ? ["Ctrl", "N / Ctrl", "Shift", "O"] : ["Ctrl", "N"]);
  });
});

describe("grokChordFor", () => {
  it("reads Alt+Up and Alt+Down as previous and next bot on every platform", () => {
    for (const mac of [true, false]) {
      expect(grokChordFor(press("ArrowUp", { altKey: true }), mac)).toBe("previous-bot");
      expect(grokChordFor(press("ArrowDown", { altKey: true }), mac)).toBe("next-bot");
      expect(grokChordFor(press("ArrowDown", { altKey: true, shiftKey: true }), mac)).toBeNull();
      expect(grokChordFor(press("ArrowDown"), mac)).toBeNull();
    }
  });

  it("reads Control+Tab and Control+Shift+Tab as cycling, with Control on macOS too", () => {
    for (const mac of [true, false]) {
      expect(grokChordFor(press("Tab", { ctrlKey: true }), mac)).toBe("next-bot");
      expect(grokChordFor(press("Tab", { ctrlKey: true, shiftKey: true }), mac)).toBe("previous-bot");
      expect(grokChordFor(press("Tab"), mac)).toBeNull();
    }
    expect(grokChordFor(press("Tab", { metaKey: true }), true)).toBeNull();
  });

  it("reads Cmd/Ctrl+[ and ] as back and forward", () => {
    expect(grokChordFor(press("[", { metaKey: true }, "BracketLeft"), true)).toBe("history-back");
    expect(grokChordFor(press("]", { metaKey: true }, "BracketRight"), true)).toBe("history-forward");
    expect(grokChordFor(press("[", { ctrlKey: true }, "BracketLeft"), false)).toBe("history-back");
    expect(grokChordFor(press("]", { ctrlKey: true }, "BracketRight"), false)).toBe("history-forward");
    // the other platform's modifier is not the chord
    expect(grokChordFor(press("[", { ctrlKey: true }, "BracketLeft"), true)).toBeNull();
    expect(grokChordFor(press("[", { metaKey: true }, "BracketLeft"), false)).toBeNull();
    // with Shift it is not in the list
    expect(grokChordFor(press("{", { metaKey: true, shiftKey: true }, "BracketLeft"), true)).toBeNull();
  });

  it("reads the bot panel's chords: Cmd+Shift+I or Cmd+Option+B on macOS, Ctrl+Alt+B elsewhere", () => {
    expect(grokChordFor(press("I", { metaKey: true, shiftKey: true }, "KeyI"), true)).toBe("conversation-details");
    // Option changes the character typed: the physical key is read
    expect(grokChordFor(press("∫", { metaKey: true, altKey: true }, "KeyB"), true)).toBe("conversation-details");
    expect(grokChordFor(press("b", { ctrlKey: true, altKey: true }, "KeyB"), false)).toBe("conversation-details");
    // Ctrl+Shift+I is not the chord off macOS
    expect(grokChordFor(press("I", { ctrlKey: true, shiftKey: true }, "KeyI"), false)).toBeNull();
    expect(grokChordFor(press("b", { metaKey: true }, "KeyB"), true)).toBeNull();
  });

  it("reads Cmd/Ctrl+Enter as send, Cmd/Ctrl+Shift+M or W as Connections, Cmd/Ctrl+Comma as Settings", () => {
    for (const [mac, mod] of [[true, "metaKey"], [false, "ctrlKey"]] as const) {
      expect(grokChordFor(press("Enter", { [mod]: true }), mac)).toBe("send");
      expect(grokChordFor(press("Enter"), mac)).toBeNull();
      expect(grokChordFor(press("M", { [mod]: true, shiftKey: true }, "KeyM"), mac)).toBe("connect-apps");
      expect(grokChordFor(press("W", { [mod]: true, shiftKey: true }, "KeyW"), mac)).toBe("connect-apps");
      expect(grokChordFor(press("m", { [mod]: true }, "KeyM"), mac)).toBeNull();
      expect(grokChordFor(press(",", { [mod]: true }), mac)).toBe("settings");
    }
  });

  it("leaves a key another handler took, and an input method's keys", () => {
    expect(grokChordFor({ ...press("ArrowUp", { altKey: true }), defaultPrevented: true }, true)).toBeNull();
    expect(grokChordFor({ ...press("Enter", { metaKey: true }), isComposing: true }, true)).toBeNull();
  });

  it("knows Sagax's own previous and next bot chord, which the list does not have", () => {
    expect(isOwnSwitchBotChord(press("[", { metaKey: true, shiftKey: true }))).toBe(true);
    expect(isOwnSwitchBotChord(press("]", { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isOwnSwitchBotChord(press("[", { metaKey: true }))).toBe(false);
  });
});

describe("the shortcuts catalog of the dots layout (#8717)", () => {
  const dots = shortcutGroupsForChords("enter", "dots");

  it("has no default chord for searching past chats, and keeps the command menu's two", () => {
    expect(row(dots, "search-everything")).toBeUndefined();
    expect(row(dots, "command-palette")?.description).toBe("Command palette");
    expect(row(dots, "new-bot")?.description).toBe("New chat");
    expect(ids(dots, "essentials")).toEqual(["command-palette", "search-past-chats", "new-bot", "send-message", "jump-bot", "toggle-sidebar", "settings", "shortcuts-cheat-sheet"]);
  });

  it("opens Settings with Cmd/Ctrl+Comma on every platform", () => {
    expect(row(dots, "settings")).toMatchObject({ macKeys: ["⌘", ","], winKeys: ["Ctrl", ","] });
  });

  it("finds the next match with Cmd/Ctrl+G and the previous one with Shift", () => {
    expect(row(dots, "find-next")).toMatchObject({
      description: "Next / previous match",
      macKeys: ["⌘", "G"], winKeys: ["Ctrl", "G"],
      alt: { macKeys: ["⌘", "⇧", "G"], winKeys: ["Ctrl", "Shift", "G"] },
    });
  });

  it("gives Cmd/Ctrl+L to going to a line and Up to the previous prompt", () => {
    expect(row(dots, "quote-selection")).toBeUndefined();
    expect(row(dots, "browser-address")).toBeUndefined();
    expect(row(dots, "go-to-line")).toMatchObject({ description: "Go to a line", macKeys: ["⌘", "L"], winKeys: ["Ctrl", "L"] });
    expect(row(dots, "edit-last-message")).toBeUndefined();
    expect(row(dots, "restore-prompt")).toMatchObject({ description: "Bring back last message", hint: "Empty message field", macKeys: ["↑"], winKeys: ["↑"] });
    expect(ids(dots, "chat")).toEqual(["focus-composer", "find-conversation", "find-next", "dictate", "go-to-line", "new-line", "restore-prompt", "send-suggestion"]);
  });

  it("shows the work review under Option+U and nothing else on Option+U", () => {
    expect(row(dots, "work-review")).toMatchObject({ description: "Work review", macKeys: ["⌘", "⌥", "U"], winKeys: ["Ctrl", "Alt", "U"] });
    expect(ids(dots, "navigation")).toEqual(["switch-bot", "visit-history", "private-chat", "pin-chat", "rename-chat", "work-review", "archive-chat", "mark-unread"]);
  });

  it("gives Cmd/Ctrl+Shift+N to a chat that is not remembered, then pins, archives and marks the open chat unread", () => {
    expect(row(dots, "new-group")).toBeUndefined();
    expect(row(dots, "private-chat")).toMatchObject({ macKeys: ["⌘", "⇧", "N"], winKeys: ["Ctrl", "Shift", "N"] });
    expect(row(dots, "pin-chat")).toMatchObject({ description: "Pin or unpin chat", macKeys: ["⌘", "⌥", "P"], winKeys: ["Ctrl", "Alt", "P"] });
    expect(row(dots, "rename-chat")).toMatchObject({ macKeys: ["⌘", "⌥", "R"], winKeys: ["Ctrl", "Alt", "R"] });
    expect(row(dots, "archive-chat")).toMatchObject({ description: "Archive chat", macKeys: ["⌘", "⇧", "A"], winKeys: ["Ctrl", "Shift", "A"] });
    expect(row(dots, "mark-unread")).toMatchObject({ macKeys: ["⌘", "⇧", "U"], winKeys: ["Ctrl", "Shift", "U"] });
    expect(ids(dots, "navigation")).toEqual(["switch-bot", "visit-history", "private-chat", "pin-chat", "rename-chat", "work-review", "archive-chat", "mark-unread"]);
  });

  it("starts the voice conversation with Control+Shift+V on macOS only, and keeps Mute and Hang up", () => {
    expect(row(dots, "start-voice")).toMatchObject({ description: "Start a call", macKeys: ["⌃", "⇧", "V"], winKeys: [] });
    expect(ids(dots, "calls")).toEqual(["start-voice", "live-call-mute", "live-call-hang-up"]);
  });

  it("lists Cmd/Ctrl+Shift+B as the next layout; the bot's screen keeps its button and loses the chord", () => {
    expect(row(dots, "toggle-screen-panel")).toBeUndefined();
    expect(row(dots, "next-layout")).toMatchObject({ description: "Next layout", macKeys: ["⌘", "⇧", "B"], winKeys: ["Ctrl", "Shift", "B"] });
    expect(ids(dots, "panels")[0]).toBe("next-layout");
    for (const chords of ["sagax", "grok"] as const) {
      const groups = shortcutGroupsForChords("enter", chords);
      expect(row(groups, "next-layout"), chords).toBeUndefined();
      expect(row(groups, "toggle-screen-panel"), chords).toBeDefined();
    }
  });

  it("lists Search past chats with no chord, for the person to assign, in Essentials", () => {
    expect(row(dots, "search-past-chats")).toMatchObject({ description: "Search past chats", macKeys: [], winKeys: [], assignable: true });
    expect(ids(dots, "essentials")).toContain("search-past-chats");
    for (const chords of ["sagax", "grok"] as const) expect(row(shortcutGroupsForChords("enter", chords), "search-past-chats"), chords).toBeUndefined();
  });

  it("leaves every other row as Sagax has it, with any send key", () => {
    const touched = new Set(["command-palette", "new-bot", "search-everything", "settings", "quote-selection", "edit-last-message", "new-group", "toggle-screen-panel"]);
    expect(row(dots, "find-conversation")).toBe(row(SHORTCUT_GROUPS, "find-conversation"));
    for (const item of SHORTCUT_GROUPS.flatMap((group) => group.items)) {
      if (touched.has(item.id)) continue;
      expect(row(dots, item.id), item.id).toBe(item);
    }
    expect(dots.map((group) => group.id)).toEqual(SHORTCUT_GROUPS.map((group) => group.id));
    expect(row(shortcutGroupsForChords("mod-enter", "dots"), "send-message")).toMatchObject({ macKeys: ["⌘", "Return"], winKeys: ["Ctrl", "Enter"] });
  });

  it("leaves the grok layout's list as it was", () => {
    const grok = shortcutGroupsForChords("enter", "grok");
    for (const added of ["find-next", "browser-address", "restore-prompt", "private-chat", "pin-chat", "rename-chat", "archive-chat", "mark-unread", "start-voice"]) expect(row(grok, added), added).toBeUndefined();
    for (const kept of ["search-everything", "quote-selection", "edit-last-message", "new-group"]) expect(row(grok, kept), kept).toBe(row(SHORTCUT_GROUPS, kept));
  });
});

describe("dotsChordFor", () => {
  it("reads the open chat's chords with Cmd on macOS and Ctrl elsewhere", () => {
    expect(dotsChordFor(press("π", { metaKey: true, altKey: true }, "KeyP"), true)).toBe("pin-chat");
    expect(dotsChordFor(press("p", { ctrlKey: true, altKey: true }, "KeyP"), false)).toBe("pin-chat");
    expect(dotsChordFor(press("A", { metaKey: true, shiftKey: true }), true)).toBe("archive-chat");
    expect(dotsChordFor(press("U", { ctrlKey: true, shiftKey: true }), false)).toBe("mark-unread");
    expect(dotsChordFor(press("N", { metaKey: true, shiftKey: true }), true)).toBe("private-chat");
    // the other platform's modifier is not this chord
    expect(dotsChordFor(press("A", { ctrlKey: true, shiftKey: true }), true)).toBeNull();
    expect(dotsChordFor(press("A", { metaKey: true, shiftKey: true }), false)).toBeNull();
    expect(dotsChordFor(press("p", { metaKey: true }), true)).toBeNull();
  });

  it("reads Cmd/Ctrl+Shift+B as the next layout", () => {
    expect(dotsChordFor(press("B", { metaKey: true, shiftKey: true }), true)).toBe("next-layout");
    expect(dotsChordFor(press("B", { ctrlKey: true, shiftKey: true }), false)).toBe("next-layout");
    expect(dotsChordFor(press("И", { ctrlKey: true, shiftKey: true }, "KeyB"), false)).toBe("next-layout");
    expect(dotsChordFor(press("b", { metaKey: true }), true)).toBeNull();
  });

  it("reads Cmd/Ctrl+L as going to a line and Cmd/Ctrl+Comma as Settings", () => {
    expect(dotsChordFor(press("l", { metaKey: true }), true)).toBe("go-to-line");
    expect(dotsChordFor(press("l", { ctrlKey: true }), false)).toBe("go-to-line");
    expect(dotsChordFor(press(",", { ctrlKey: true }), false)).toBe("settings");
    expect(dotsChordFor(press("l"), true)).toBeNull();
  });

  it("reads Cmd/Ctrl+Option+U as the work review, and nothing on Option+U alone or with Shift", () => {
    expect(dotsChordFor(press("u", { metaKey: true, altKey: true }, "KeyU"), true)).toBe("work-review");
    expect(dotsChordFor(press("U", { ctrlKey: true, altKey: true }, "KeyU"), false)).toBe("work-review");
    expect(dotsChordFor(press("u", { altKey: true }, "KeyU"), true)).toBeNull();
    expect(dotsChordFor(press("U", { metaKey: true, shiftKey: true, altKey: true }), true)).toBeNull();
    expect(dotsChordFor(press("u", { ctrlKey: true, altKey: true }, "KeyU"), true)).toBeNull();
  });

  it("reads Control+Shift+V as the voice conversation on macOS only", () => {
    expect(dotsChordFor(press("V", { ctrlKey: true, shiftKey: true }), true)).toBe("start-voice");
    expect(dotsChordFor(press("V", { ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(dotsChordFor(press("V", { metaKey: true, shiftKey: true }), true)).toBeNull();
  });

  it("takes Cmd/Ctrl+Shift+F, which this list does not have, and does nothing with it", () => {
    expect(dotsChordFor(press("F", { metaKey: true, shiftKey: true }), true)).toBe("none");
    expect(dotsChordFor(press("f", { metaKey: true }), true)).toBeNull();
  });

  it("stays out of an input method's keys and of a key already answered", () => {
    expect(dotsChordFor({ ...press("l", { metaKey: true }), isComposing: true }, true)).toBeNull();
    expect(dotsChordFor({ ...press("l", { metaKey: true }), defaultPrevented: true }, true)).toBeNull();
  });

  it("reads Cmd/Ctrl+G as the next match and Shift as the previous one", () => {
    expect(dotsFindStep(press("g", { metaKey: true }), true)).toBe(1);
    expect(dotsFindStep(press("G", { metaKey: true, shiftKey: true }), true)).toBe(-1);
    expect(dotsFindStep(press("g", { ctrlKey: true }), false)).toBe(1);
    expect(dotsFindStep(press("g"), true)).toBeNull();
    expect(dotsFindStep(press("g", { metaKey: true, altKey: true }), true)).toBeNull();
  });
});

// #11827: the model menu's chord, and the chords the Claude layout's own tooltips show
describe("the claude layout's own chords", () => {
  it("opens the model menu with Cmd+Shift+I on macOS and Ctrl+Alt+I elsewhere, where Ctrl+Shift+I is the developer tools'", () => {
    expect(row(shortcutGroupsForChords("enter", "claude"), "model-menu")).toMatchObject({ description: "Open the model menu", macKeys: ["⌘", "⇧", "I"], winKeys: ["Ctrl", "Alt", "I"] });
    expect(isClaudeModelChord(press("I", { metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(isClaudeModelChord(press("i", { ctrlKey: true, altKey: true }), false)).toBe(true);
    for (const [key, mods, isMac] of [
      ["i", { metaKey: true }, true], ["i", { metaKey: true, altKey: true }, true], ["I", { ctrlKey: true, shiftKey: true }, false],
      ["I", { metaKey: true, shiftKey: true, altKey: true }, true], ["o", { metaKey: true, shiftKey: true }, true],
    ] as const) expect(isClaudeModelChord(press(key, mods), isMac), `${key} ${JSON.stringify(mods)}`).toBe(false);
    // AltGr types a character on some keyboards
    expect(isClaudeModelChord({ ...press("i", { ctrlKey: true, altKey: true }), getModifierState: (key) => key === "AltGraph" }, false)).toBe(false);
  });

  it("collides with no other chord of that layout's list", () => {
    const groups = shortcutGroupsForChords("enter", "claude").flatMap((group) => group.items);
    for (const keys of ["macKeys", "winKeys"] as const) {
      expect(groups.filter((item) => item[keys].join(" ") === row(shortcutGroupsForChords("enter", "claude"), "model-menu")![keys].join(" "))).toHaveLength(1);
    }
  });

  it("gives a tooltip its control's chord in that layout only", () => {
    const shown = (["history-back", "history-forward", "open-inbox", "model-menu"] as const).map((control) => {
      const aria = claudeControlAriaKeys(control, "claude", true)!;
      interfaceLayoutChoice.set("claude");
      const claude = tipChordFor(aria, true);
      interfaceLayoutChoice.set("sagax");
      return [aria, claude, tipChordFor(aria, true)];
    });
    expect(shown).toEqual([
      ["Meta+[", "⌘ [", null], ["Meta+]", "⌘ ]", null],
      // a row of the shared catalog already had its chord everywhere
      ["Meta+Shift+E", "⌘ ⇧ E", "⌘ ⇧ E"],
      ["Meta+Shift+I", "⌘ ⇧ I", null],
    ]);
    expect(claudeControlAriaKeys("history-back", "claude", false)).toBe("Control+[");
    for (const chords of ["sagax", "grok", "dots"] as const) expect(claudeControlAriaKeys("open-inbox", chords), chords).toBeUndefined();
  });

  it("adds its row to no other layout", () => {
    for (const chords of ["sagax", "grok", "dots"] as const) expect(row(shortcutGroupsForChords("enter", chords), "model-menu"), chords).toBeUndefined();
  });
});
