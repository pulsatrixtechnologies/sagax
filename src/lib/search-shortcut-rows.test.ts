// @vitest-environment happy-dom
// #8696: the shortcuts window names the two searches of the layout whose
// search chords are split; every other layout reads the catalog's own words.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { setLocale } from "./i18n";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice } from "./interface-layout";
import { SHORTCUT_GROUPS } from "./keyboard-shortcuts";

const item = (id: string) => SHORTCUT_GROUPS.flatMap((group) => group.items).find((entry) => entry.id === id)!;

beforeAll(() => setLocale("en"));
afterEach(() => {
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
});

describe("the two search rows of the shortcuts catalog", () => {
  it("default layout and every layout but grok: Search (bots and commands), Search messages", () => {
    for (const id of INTERFACE_LAYOUT_IDS.filter((layout) => layout !== "grok")) {
      interfaceLayoutChoice.set(id);
      expect([id, item("command-palette").description, item("command-palette").hint]).toEqual([id, "Search", "Bots and commands"]);
      expect([id, item("search-everything").description, item("search-everything").hint]).toEqual([id, "Search messages", undefined]);
    }
  });

  it("grok: ⌘K finds messages and files, ⌘⇧F searches bots", () => {
    interfaceLayoutChoice.set("grok");
    expect(item("command-palette").description).toBe("Search");
    expect(item("command-palette").hint).toBe("Messages and files");
    expect(item("search-everything").description).toBe("Search bots");
    expect(item("search-everything").hint).toBeUndefined();
  });

  it("keeps each row's keys", () => {
    // the keys carry the reference's second chord too (⌘⇧P, #8717): the
    // search row helper only rewrites the description and the hint
    expect(item("command-palette").macKeys).toEqual(["⌘", "K / ⌘", "⇧", "P"]);
    expect(item("command-palette").winKeys).toEqual(["Ctrl", "K / Ctrl", "Shift", "P"]);
    expect(item("search-everything").macKeys).toEqual(["⌘", "⇧", "F"]);
    expect(item("search-everything").winKeys).toEqual(["Ctrl", "Shift", "F"]);
  });
});
