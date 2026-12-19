// @vitest-environment happy-dom
// The browser's toolbar follows the worn page: the theme-color meta (index.html,
// fixed at the default skin's ground) is rewritten by applySkin from the worn
// skin's own --color-app token, so a light preset never keeps a dark toolbar
// (#8477). The test wears the token the way a skin's CSS block does.
import { expect, it } from "vitest";
import { applySkin } from "./skins";

const metaContent = () => document.querySelector('meta[name="theme-color"]')?.getAttribute("content");

it("points theme-color at the worn skin's ground, light and dark alike", () => {
  document.head.innerHTML = '<meta name="theme-color" content="#070707" />';
  const root = document.documentElement;
  try {
    root.style.setProperty("--color-app", "#fcfcfc");
    applySkin("reference-light");
    expect(metaContent()).toBe("#fcfcfc");
    root.style.setProperty("--color-app", "#191919");
    applySkin("claude-dark");
    expect(metaContent()).toBe("#191919");
    // A skin still loading its sheet reads nothing: the meta keeps its last
    // colour rather than being emptied.
    root.style.removeProperty("--color-app");
    applySkin("dots-light");
    expect(metaContent()).toBe("#191919");
  } finally {
    root.style.removeProperty("--color-app");
    delete root.dataset.skin;
    delete root.dataset.skinTint;
    localStorage.clear();
  }
});