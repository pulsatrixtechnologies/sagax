// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botReplyBubbles } from "@/lib/bot-reply-bubbles";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import { personalizeEntry } from "@/lib/personalize-preferences";
import { getUiLayout } from "@/lib/ui-layout/preference";
import { findFamily, placeOfSkin } from "@/lib/skin-families";
import { ConfirmProvider } from "../ConfirmProvider";
import { InterfacePresets } from "./InterfacePresets";
import { setConversationHeader } from "@/lib/conversation-header";
import { INTERFACE_LAYOUT_KEY } from "@/lib/interface-layout";
import { applyInterfacePreset, INTERFACE_PRESETS } from "@/lib/interface-presets";
import { chooseSkin, readSkin, readSkinTint } from "@/lib/skins";

let root: Root;
let container: HTMLDivElement;

const render = () => act(() => root.render(createElement(ConfirmProvider, null, createElement(InterfacePresets))));

beforeEach(() => {
  try { localStorage.clear(); } catch { /* no storage */ }
  stubViewport(1280);
  applyInterfacePreset("sagax");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  render();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const tile = (id: string) => container.querySelector<HTMLButtonElement>(`[data-skin-family="${id}"]`);
const checked = () => container.querySelector('[data-skin-family][aria-pressed="true"]')?.getAttribute("data-skin-family");

// The window's width through matchMedia, the sidebar's own breakpoints
// (SIDEBAR_DRAWER_BELOW, src/lib/sidebar-preferences.ts): under it the drawer
// (the phone), above it the desktop window (#8729).
function stubViewport(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = Number(/(\d+)px/.exec(query)?.[1] ?? 0);
    return { matches: width >= min, media: query, addEventListener() {}, removeEventListener() {} };
  });
}
const renderAt = (width: number) => {
  act(() => root.unmount());
  stubViewport(width);
  root = createRoot(container);
  render();
};

describe("Appearance", () => {
  it("shows one named grid with six desktop choices and no layout menu", () => {
    const grid = container.querySelector('[role="group"][aria-label="Appearance"]')!;
    expect([...grid.querySelectorAll("[data-skin-family]")].map((button) => button.textContent)).toEqual([
      "Pulsatrix", "Studio", "Atelier", "Claude", findFamily("reference")!.name, "Dots",
    ]);
    expect(container.querySelector("[data-pill-select]")).toBeNull();
    expect(checked()).toBe("pulsatrix");
  });

  it.each([
    ["pulsatrix", "sagax"], ["studio", "sagax"], ["atelier", "sagax"],
    ["claude", "claude"], ["reference", "grok"], ["duet", "duet"], ["dots", "dots"],
  ] as const)("applies %s with the %s settings", async (family, id) => {
    await act(async () => { applyInterfacePreset(id === "dots" ? "claude" : "dots"); });
    renderAt(390);
    await act(async () => { tile(family)!.click(); });
    const preset = INTERFACE_PRESETS[id];
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe(id);
    expect(placeOfSkin(readSkin(), readSkinTint()).family.id).toBe(family);
    expect(checked()).toBe(family);
    expect(botReplyBubbles.get()).toBe(preset.bubbles);
    expect(followUpSuggestions.get()).toBe(preset.followUps);
    for (const key of ["composerSuggestions", "lightModelMenu", "projects", "sidePanelLibrary"] as const) {
      expect(personalizeEntry(key).choice.get()).toBe(preset[key]);
    }
    expect(getUiLayout().zones.composerBar.hidden.includes("model")).toBe(id === "dots");
    renderAt(390);
    expect(checked()).toBe(family);
    expect(placeOfSkin(readSkin(), readSkinTint()).family.id).toBe(family);
  });

  it("keeps the phone choice while showing the desktop fallback", () => {
    act(() => { applyInterfacePreset("duet"); });
    renderAt(1280);
    expect(tile("duet")).toBeNull();
    expect(checked()).toBe("pulsatrix");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("duet");
    renderAt(390);
    expect(checked()).toBe("duet");
  });

  it("checks the layout of a mixed pair and waits for explicit confirmation even on that tile", async () => {
    act(() => {
      applyInterfacePreset("grok");
      chooseSkin("atelier", false);
      setConversationHeader("title");
    });
    renderAt(1280);
    expect(checked()).toBe("reference");
    expect(readSkin()).toBe("atelier");
    act(() => { tile("reference")!.click(); });
    expect(readSkin()).toBe("atelier");
    await act(async () => { document.querySelector<HTMLButtonElement>("[data-confirm-action]")!.click(); });
    expect(readSkin()).toBe("reference-light");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("grok");
  });
});
