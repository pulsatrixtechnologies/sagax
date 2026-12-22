// @vitest-environment happy-dom
// The browser's toolbar follows the worn page: the theme-color meta (index.html,
// fixed at the default skin's ground) is rewritten by applySkin from the worn
// skin's own --color-app token, so a light preset never keeps a dark toolbar
// (#8477). The test wears the token the way a skin's CSS block does.
import { expect, it } from "vitest";
import { applySkin, chooseSkin, readSkin } from "./skins";
import { setRetroEnabled } from "./retro98";
import { applyBotPreference } from "./user-preferences-sync";

const metaContent = () => document.querySelector('meta[name="theme-color"]')?.getAttribute("content");

it("points theme-color at the worn skin's ground, light and dark alike", () => {
  document.head.innerHTML = '<meta name="theme-color" content="#1b1916" />';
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

it("replaces the former default nobody chose, and keeps one named by a bot", () => {
  try {
    localStorage.setItem("omb-skin", "pulsatrix");
    expect(readSkin()).toBe("sagax-dark");
    // Hibou 98 worn over it gives today's default back
    applySkin("pulsatrix");
    setRetroEnabled(true, { notify: false });
    setRetroEnabled(false, { notify: false });
    expect(readSkin()).toBe("sagax-dark");
    expect(document.documentElement.dataset.skin).toBe("sagax-dark");
    applyBotPreference("omb-skin", "pulsatrix");
    expect(readSkin()).toBe("pulsatrix");
    chooseSkin("sagax-light", true);
    expect(readSkin()).toMatch(/^sagax-/);
  } finally {
    delete document.documentElement.dataset.skin;
    localStorage.clear();
  }
});
