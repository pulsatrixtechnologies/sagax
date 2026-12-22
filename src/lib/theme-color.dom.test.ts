// @vitest-environment happy-dom
// The browser's toolbar follows the worn page: the theme-color meta (index.html,
// fixed at the default skin's ground) is rewritten by applySkin from the worn
// skin's own --color-app token, so a light preset never keeps a dark toolbar
// (#8477). The test wears the token the way a skin's CSS block does.
import { expect, it, vi } from "vitest";
import { applySkin, chooseSkin, installSkinAutoFollow, readSkin } from "./skins";
import { rememberVariant } from "./skin-families";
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

/** A system whose scheme the test switches while the app is open. */
function system(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = { matches: dark, addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) };
  vi.stubGlobal("matchMedia", () => query);
  return { set(next: boolean) { query.matches = next; for (const f of listeners) f(); } };
}

// D-20261221-212
it("follows the system live until the person picks a mode, then keeps the pick", () => {
  const worn = () => document.documentElement.dataset.skin;
  const scheme = system(true);
  const stop = installSkinAutoFollow();
  try {
    applySkin(readSkin());
    expect(worn()).toBe("sagax-dark");
    scheme.set(false);
    expect(worn()).toBe("sagax-light");
    expect(readSkin()).toBe("sagax-light");
    scheme.set(true);
    expect(worn()).toBe("sagax-dark");
    // Hibou 98 tried over it gives the system's scheme back
    setRetroEnabled(true, { notify: false });
    scheme.set(false);
    expect(worn()).toBe("retro98");
    setRetroEnabled(false, { notify: false });
    expect(worn()).toBe("sagax-light");
    // picked in Settings: the family's variant is remembered
    rememberVariant("sagax", "basic");
    chooseSkin("sagax-light", false);
    scheme.set(true);
    expect(worn()).toBe("sagax-light");
    expect(readSkin()).toBe("sagax-light");
    localStorage.clear();
    applyBotPreference("omb-skin", "sagax-light");
    expect(readSkin()).toBe("sagax-light");
  } finally {
    stop();
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.skin;
    localStorage.clear();
  }
});

it("replaces the former default nobody chose, and keeps one named by a bot", () => {
  system(true);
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
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.skin;
    localStorage.clear();
  }
});
