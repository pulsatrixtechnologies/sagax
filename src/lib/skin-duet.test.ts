// @vitest-environment happy-dom
// The layout inspired by Claude Duet belongs to the iPhone app
// (M-20261221-166, M-20261221-168): the web and the desktop no longer offer
// it. A person who chose it wears the default here, light or dark as they
// were, and the stored choice stays as it is until they pick another theme.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanDesktopAppearance } from "../../shared/desktop-appearance";
import { startDesktopAppearanceSync } from "./desktop-appearance-sync";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, useInterfaceLayout } from "./interface-layout";
import { applyInterfacePreset, interfacePresetIdOf, INTERFACE_PRESET_IDS, selectedAppearance } from "./interface-presets";
import { skinBootstrapInlineScript } from "./skin-bootstrap";
import { placeOfSkin, SKIN_FAMILY_IDS } from "./skin-families";
import { applySkin, chooseSkin, installSkinAutoFollow, readSkin, readSkinTint, SKIN_IDS } from "./skins";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stored = () => localStorage.getItem("omb-skin");
const worn = () => document.documentElement.dataset.skin;
let dark = false;
let follow = () => {};

beforeEach(() => {
  localStorage.clear();
  dark = false;
  delete document.documentElement.dataset.skin;
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    get matches() { return query.includes("dark") ? dark : false; },
    addEventListener: (_: string, listener: () => void) => { if (query.includes("dark")) follow = listener; },
    removeEventListener() {},
  }));
});

describe("Claude Duet is not offered on the web or the desktop", () => {
  it("no layout, preset, family or skin carries it", () => {
    for (const ids of [INTERFACE_LAYOUT_IDS, INTERFACE_PRESET_IDS, SKIN_FAMILY_IDS, SKIN_IDS] as const) {
      expect((ids as readonly string[]).filter((id) => id.startsWith("duet"))).toEqual([]);
    }
    expect(interfacePresetIdOf("duet")).toBeNull();
  });
});

describe("a stored Claude Duet choice", () => {
  it("wears the default layout and keeps the stored one", () => {
    localStorage.setItem(INTERFACE_LAYOUT_KEY, "duet");
    let id = "";
    const Probe = () => { id = useInterfaceLayout().id; return null; };
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
    act(() => root.unmount());
    expect(id).toBe("sagax");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("duet");
  });

  it.each([["duet-light", "pulsatrix-light"], ["duet-dark", "pulsatrix"]])("%s wears %s through a restart and stays stored", (choice, skin) => {
    localStorage.setItem("omb-skin", choice);
    expect(readSkin()).toBe(skin);
    expect(readSkinTint()).toBeNull();
    applySkin(readSkin());
    expect(worn()).toBe(skin);
    expect(stored()).toBe(choice);
    expect(selectedAppearance(interfaceLayoutChoice.get(), placeOfSkin(readSkin()).family.id)).toBe("pulsatrix");
  });

  it("the first paint wears the same skin", () => {
    for (const [choice, skin] of [["duet-light", "pulsatrix-light"], ["duet-dark", "pulsatrix"]]) {
      localStorage.setItem("omb-skin", choice!);
      // eslint-disable-next-line no-new-func
      new Function(skinBootstrapInlineScript())();
      expect(worn()).toBe(skin);
      expect(document.documentElement.dataset.skinTint).toBeUndefined();
    }
  });

  it("follows the system under Auto without losing the choice", () => {
    localStorage.setItem("omb-skin", "duet-light");
    localStorage.setItem("omb-skin-mode", "auto");
    applySkin(readSkin());
    const remove = installSkinAutoFollow();
    dark = true;
    follow();
    expect(worn()).toBe("pulsatrix");
    expect(stored()).toBe("duet-light");
    remove();
  });

  it("gives way to a theme the person picks, the default included", () => {
    localStorage.setItem("omb-skin", "duet-light");
    applySkin(readSkin());
    chooseSkin("pulsatrix-light", false);
    expect(stored()).toBe("pulsatrix-light");
    localStorage.setItem("omb-skin", "duet-light");
    localStorage.setItem(INTERFACE_LAYOUT_KEY, "duet");
    applyInterfacePreset("sagax");
    expect(stored()).toBe("pulsatrix-light");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("sagax");
  });

  it("reaches the phone from a personal computer as it was chosen", async () => {
    expect(cleanDesktopAppearance({ "omb-skin": "duet-dark" })).toEqual({ "omb-skin": "duet-dark" });
    localStorage.setItem("omb-skin", "duet-dark");
    applySkin(readSkin());
    const sent: unknown[] = [];
    await startDesktopAppearanceSync({
      storage: localStorage,
      setInterval: (() => 0) as never,
      apply: () => {},
      fetch: (async (_url: string, init?: RequestInit) => {
        if (init?.body) sent.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ preferences: {} }), { status: 200 });
      }) as never,
    });
    expect(sent).toEqual([{ preferences: expect.objectContaining({ "omb-skin": "duet-dark" }) }]);
  });
});
