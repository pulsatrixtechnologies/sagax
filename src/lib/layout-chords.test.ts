// @vitest-environment happy-dom
// #8697: the grok layout wears the desktop chords that app
// publishes (its help page's keyboard shortcuts, read 2026-12-19). Every
// other layout keeps Sagax's own catalog and keys, row by row.
import { afterEach, describe, expect, it } from "vitest";

import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, INTERFACE_LAYOUTS, interfaceLayoutChoice } from "./interface-layout";
import { SHORTCUT_GROUPS, shortcutGroupsFor, type ShortcutGroup } from "./keyboard-shortcuts";
import { activeChords, grokChordFor, isOwnSwitchBotChord, shortcutGroupsForChords } from "./layout-chords";
import { SEND_KEYS } from "./send-key";

afterEach(() => {
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
});

const others = INTERFACE_LAYOUT_IDS.filter((id) => id !== "grok");
const row = (groups: readonly ShortcutGroup[], id: string) => groups.flatMap((group) => group.items).find((item) => item.id === id);
const ids = (groups: readonly ShortcutGroup[], group: string) => groups.find((entry) => entry.id === group)!.items.map((item) => item.id);
const press = (key: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>> = {}, code?: string) =>
  ({ key, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, defaultPrevented: false, ...mods });

describe("the chords slot", () => {
  it("is the reference app's published list in that layout only", () => {
    expect(INTERFACE_LAYOUTS.grok.chords).toBe("grok");
    for (const id of others) expect(INTERFACE_LAYOUTS[id].chords, id).toBe("sagax");
  });

  it("follows the layout the person wears", () => {
    expect(activeChords()).toBe("sagax");
    interfaceLayoutChoice.set("grok");
    expect(activeChords()).toBe("grok");
    interfaceLayoutChoice.set("claude");
    expect(activeChords()).toBe("sagax");
  });
});

describe("the shortcuts catalog of the grok layout", () => {
  const grok = shortcutGroupsForChords("enter", "grok");

  it("changes bot with Alt+Up and Alt+Down", () => {
    expect(row(grok, "switch-bot")).toMatchObject({ macKeys: ["⌥", "↑ / ↓"], winKeys: ["Alt", "↑ / ↓"] });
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
    const touched = new Set(["switch-bot", "send-message", "settings", "live-call-mute", "reorder-section"]);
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
    for (const added of ["cycle-bots", "visit-history", "conversation-details", "connect-apps"]) expect(row(groups, added), added).toBeUndefined();
  });

  it("is what the person's layout gives when no chords are passed", () => {
    interfaceLayoutChoice.set(id);
    expect(shortcutGroupsForChords("enter")).toBe(SHORTCUT_GROUPS);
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
