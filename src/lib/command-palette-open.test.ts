// @vitest-environment happy-dom
// #8696: ⌘⇧F opens the bots search in the layout whose two search chords are
// split (Inspired by Grok Bot) and the one palette in every other layout.
import { afterEach, describe, expect, it } from "vitest";
import { OPEN_PALETTE_EVENT, openBotSearch, openCommandPalette, openSearchChord } from "./command-palette-open";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice } from "./interface-layout";

function scopeAsked(open: () => void): unknown {
  let detail: unknown = "none";
  const listen = (event: Event) => { detail = (event as CustomEvent).detail ?? "all"; };
  window.addEventListener(OPEN_PALETTE_EVENT, listen);
  open();
  window.removeEventListener(OPEN_PALETTE_EVENT, listen);
  return detail;
}

afterEach(() => {
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
});

describe("what the search chord opens", () => {
  it("the palette's own open asks for everything, the bots open for the bots", () => {
    expect(scopeAsked(openCommandPalette)).toBe("all");
    expect(scopeAsked(openBotSearch)).toBe("bots");
  });

  it("⌘⇧F: the bots alone in the grok layout, the one palette in the default layout and every other", () => {
    for (const id of INTERFACE_LAYOUT_IDS) {
      interfaceLayoutChoice.set(id);
      expect([id, scopeAsked(openSearchChord)]).toEqual([id, id === "grok" ? "bots" : "all"]);
    }
  });
});
