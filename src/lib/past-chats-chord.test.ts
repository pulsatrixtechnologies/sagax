// @vitest-environment happy-dom
// #8717: searching past chats has no default chord in the published list; the
// person assigns one from the shortcuts sheet, kept on this computer.
import { afterEach, describe, expect, it } from "vitest";

import { chordCaps, chordOfEvent, chordUsedBy, isReservedChord, pastChatsChord, PAST_CHATS_CHORD_KEY } from "./past-chats-chord";
import { interfaceLayoutChoice } from "./interface-layout";
import { shortcutGroupsForChords } from "./layout-chords";

const press = (key: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>> = {}, code?: string) =>
  ({ key, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

afterEach(() => {
  pastChatsChord.set(null);
  localStorage.clear();
  interfaceLayoutChoice.set("sagax");
});

describe("reading a key press as a chord", () => {
  it("needs Cmd or Ctrl on macOS, and Ctrl elsewhere", () => {
    expect(chordOfEvent(press("F", { metaKey: true, shiftKey: true }), true)).toBe("meta+shift+f");
    expect(chordOfEvent(press("f", { ctrlKey: true }), true)).toBe("ctrl+f");
    expect(chordOfEvent(press("F", { ctrlKey: true, shiftKey: true }), false)).toBe("ctrl+shift+f");
    expect(chordOfEvent(press("f", { metaKey: true }), false)).toBeNull();
    expect(chordOfEvent(press("f", { shiftKey: true, altKey: true }), true)).toBeNull();
  });

  it("is nothing on a modifier alone, and reads the physical key where a modifier changed the character", () => {
    expect(chordOfEvent(press("Shift", { ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(chordOfEvent(press("Meta", { metaKey: true }), true)).toBeNull();
    expect(chordOfEvent(press("ƒ", { metaKey: true, altKey: true }, "KeyF"), true)).toBe("meta+alt+f");
    expect(chordOfEvent(press("{", { ctrlKey: true, shiftKey: true }, "BracketLeft"), false)).toBe("ctrl+shift+[");
    expect(chordOfEvent(press("!", { ctrlKey: true, shiftKey: true }, "Digit1"), false)).toBe("ctrl+shift+1");
  });

  it("is drawn as the platform's key caps", () => {
    expect(chordCaps("meta+shift+f", true)).toEqual(["⌘", "⇧", "F"]);
    expect(chordCaps("ctrl+alt+arrowup", true)).toEqual(["⌃", "⌥", "↑"]);
    expect(chordCaps("ctrl+shift+f", false)).toEqual(["Ctrl", "Shift", "F"]);
  });
});

describe("a chord another row already uses", () => {
  const used = (chord: string, isMac: boolean) => {
    interfaceLayoutChoice.set("dots");
    return chordUsedBy(chord, shortcutGroupsForChords("enter", "dots"), isMac)?.id ?? null;
  };

  it("names the row, alternatives and ranges included", () => {
    expect(used("meta+k", true)).toBe("command-palette");
    expect(used("meta+shift+p", true)).toBe("command-palette");
    expect(used("meta+shift+g", true)).toBe("find-next");
    expect(used("meta+5", true)).toBe("jump-bot");
    expect(used("ctrl+shift+]", false)).toBe("switch-bot");
    expect(used("ctrl+shift+b", false)).toBe("next-layout");
    expect(used("ctrl+,", false)).toBe("settings");
    expect(used("ctrl+shift+v", true)).toBe("start-voice");
  });

  it("names commands that also accept Control on macOS", () => {
    expect(used("ctrl+k", true)).toBe("command-palette");
    expect(used("ctrl+f", true)).toBe("find-conversation");
    expect(used("ctrl+meta+k", true)).toBe("command-palette");
    expect(used("ctrl+/", true)).toBe("shortcuts-cheat-sheet");
    expect(used("ctrl+n", true)).toBe("new-bot");
    expect(used("ctrl+3", true)).toBe("jump-bot");
    expect(used("ctrl+shift+]", true)).toBe("switch-bot");
    expect(used("ctrl+shift+f", true)).toBeNull();
  });

  it("leaves a free chord free", () => {
    expect(used("meta+shift+f", true)).toBeNull();
    expect(used("ctrl+shift+f", false)).toBeNull();
  });
});

describe("the assigned chord", () => {
  it("is not assigned until the person assigns one, and is kept on this computer", () => {
    expect(pastChatsChord.get()).toBeNull();
    pastChatsChord.set("ctrl+shift+f");
    expect(localStorage.getItem(PAST_CHATS_CHORD_KEY)).toBe("ctrl+shift+f");
    pastChatsChord.set(null);
    expect(pastChatsChord.get()).toBeNull();
  });

  // copying, pasting, undoing, reloading or closing the tab are never taken
  it("never holds a chord that edits text or drives the browser", () => {
    for (const value of ["ctrl+c", "ctrl+v", "ctrl+x", "ctrl+a", "ctrl+z", "ctrl+shift+z", "ctrl+y", "meta+r", "ctrl+shift+r", "ctrl+w", "meta+t", "meta+q", "ctrl+p", "ctrl+s", "ctrl+enter", "ctrl+backspace", "ctrl+arrowleft", "meta+shift+v", "ctrl+f5", "ctrl+shift+f5", "ctrl+f4", "ctrl+=", "ctrl+shift+=", "meta+shift+=", "ctrl+-", "ctrl+shift+-", "ctrl+0", "meta+shift+0", "ctrl+shift+i", "ctrl+shift+j", "ctrl+h", "ctrl+j", "ctrl+u", "ctrl+o"]) {
      expect(isReservedChord(value), value).toBe(true);
      localStorage.setItem(PAST_CHATS_CHORD_KEY, value);
      expect(pastChatsChord.get(), value).toBeNull();
    }
    for (const value of ["ctrl+shift+f", "meta+shift+f", "ctrl+alt+v", "ctrl+shift+m"]) expect(isReservedChord(value), value).toBe(false);
  });

  it("reads a stored value that is no chord as not assigned", () => {
    for (const value of ["", "f", "shift+f", "hello", "ctrl+"]) {
      localStorage.setItem(PAST_CHATS_CHORD_KEY, value);
      expect(pastChatsChord.get(), value).toBeNull();
    }
  });
});
