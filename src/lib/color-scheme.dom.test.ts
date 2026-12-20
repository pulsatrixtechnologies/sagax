// @vitest-environment happy-dom
// A skin says through its tokens what the components read (color-scheme.ts):
// light or dark (--code-color-scheme), and whether the person's bubble keeps
// the skin's own grey (--skin-user-bubble: own, the Claude family of the
// interface presets, M-20261217-036), which botBubbleVars then leaves alone.
import { describe, expect, it } from "vitest";
import { readColorScheme, readOwnUserBubble, readSkinAccentBlack } from "./color-scheme";

describe("what a skin says through its tokens", () => {
  it("reads the scheme and the own bubble from the worn skin's root", () => {
    const root = document.createElement("div");
    document.body.append(root);
    expect([readColorScheme(root), readOwnUserBubble(root)]).toEqual(["dark", false]);
    root.style.setProperty("--code-color-scheme", "light");
    root.style.setProperty("--skin-user-bubble", "own");
    expect([readColorScheme(root), readOwnUserBubble(root)]).toEqual(["light", true]);
    root.remove();
  });

  // #8695: a theme offers the accent choice of a 1:1 by naming its black
  it("reads the theme's black where it offers the accent choice, null elsewhere", () => {
    const root = document.createElement("div");
    document.body.append(root);
    expect(readSkinAccentBlack(root)).toBeNull();
    root.style.setProperty("--skin-accent-black", "#3B3B3B");
    expect(readSkinAccentBlack(root)).toBe("#3b3b3b");
    root.style.setProperty("--skin-accent-black", "black");
    expect(readSkinAccentBlack(root)).toBeNull();
    root.remove();
  });
});
