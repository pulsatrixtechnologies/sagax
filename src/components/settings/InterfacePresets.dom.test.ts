// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { focusPins } from "@/lib/focus-pins";
import { botReplyBubbles } from "@/lib/bot-reply-bubbles";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import { personalizeEntry } from "@/lib/personalize-preferences";
import { hideInZone, moveInZone } from "@/lib/ui-layout/draft";
import { getUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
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
  it("shows one named grid with seven desktop choices and no layout menu", () => {
    const grid = container.querySelector('[role="group"][aria-label="Appearance"]')!;
    expect([...grid.querySelectorAll("[data-skin-family]")].map((button) => button.textContent)).toEqual([
      "Sagax", "Pulsatrix Blue", "Studio", "Atelier", "Claude", findFamily("reference")!.name, "Dots",
    ]);
    expect(container.querySelector("[data-pill-select]")).toBeNull();
    expect(checked()).toBe("sagax");
  });

  it.each(["sagax", "claude", "grok", "dots"] as const)("keeps the %s layout and focus setting across classic palette changes", async (id) => {
    await act(async () => {
      applyInterfacePreset(id);
      chooseSkin("midnight", true, "red");
    });
    const layout = getUiLayout();
    const radio = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Classic palettes (Studio)"] [role="radio"]')]
      .find((button) => button.textContent === label);
    expect(radio("Light")?.getAttribute("aria-checked")).toBe("false");
    for (const focus of ["off", "on"] as const) {
      focusPins.set(focus);
      for (const [label, skin] of [["Light", "daylight"], ["Dark", "midnight"]] as const) {
        await act(async () => radio(label)!.click());
        renderAt(390);
        expect([readSkin(), readSkinTint()]).toEqual([skin, null]);
        expect(radio(label)?.getAttribute("aria-checked")).toBe("true");
        expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe(id);
        expect(getUiLayout()).toEqual(layout);
        expect(focusPins.get()).toBe(focus);
      }
    }
  });

  it("lets Customize move and hide the palette without hiding presets", () => {
    const saved = getUiLayout();
    try {
      act(() => setUiLayout(moveInZone(saved, "appearanceChoices", "classicPalette", 0)));
      expect(container.querySelector("[data-ui-movable]")?.getAttribute("data-ui-movable")).toBe("classicPalette");
      act(() => setUiLayout(hideInZone(saved, "appearanceChoices", "classicPalette")));
      expect(container.querySelector('[data-settings-row="classicPalette"]')).toBeNull();
      expect(tile("studio")).toBeTruthy();
    } finally {
      act(() => setUiLayout(saved));
    }
  });

  it("draws the shared layout in each family colour and the distinct preset shapes", () => {
    renderAt(390);
    const preview = (family: string) => tile(family)!.querySelector<HTMLElement>("[data-skin]")!;
    const shapes = ["pulsatrix", "reference", "claude", "dots"].map((family) => {
      const mini = preview(family);
      expect(mini.getAttribute("aria-hidden")).toBe("true");
      expect(mini.querySelector(".bg-bubble-user")).toBeTruthy();
      expect(mini.querySelector(".bg-inset")).toBeTruthy();
      return mini.innerHTML;
    });
    expect(new Set(shapes).size).toBe(4);
    for (const family of ["studio", "atelier"]) {
      expect(preview(family).innerHTML).toBe(shapes[0]);
      expect(preview(family).dataset.skin).not.toBe(preview("pulsatrix").dataset.skin);
    }
  });

  it.each([
    ["sagax", "sagax"], ["pulsatrix", "sagax"], ["studio", "sagax"], ["atelier", "sagax"],
    ["claude", "claude"], ["reference", "grok"], ["dots", "dots"],
  ] as const)("applies %s with the %s settings", async (family, id) => {
    await act(async () => { applyInterfacePreset(id === "dots" ? "claude" : "dots"); });
    renderAt(390);
    const shown = tile(family)!.querySelector<HTMLElement>("[data-skin]")!.dataset.skin;
    await act(async () => { tile(family)!.click(); });
    expect(readSkin()).toBe(shown);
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

  it.each([390, 1280])("shows a stored Claude Duet choice as the default at %s px and leaves it stored until another is picked", async (width) => {
    localStorage.setItem(INTERFACE_LAYOUT_KEY, "duet");
    localStorage.setItem("omb-skin", "duet-light");
    renderAt(width);
    expect(tile("duet")).toBeNull();
    expect(checked()).toBe("sagax");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("duet");
    expect(localStorage.getItem("omb-skin")).toBe("duet-light");
    await act(async () => { tile("studio")!.click(); });
    expect(checked()).toBe("studio");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("sagax");
  });

  it("shows Claude colours with the Sagax layout as custom", () => {
    act(() => { chooseSkin("claude-light", false); });
    renderAt(1280);
    expect(container.querySelectorAll('[data-skin-family][aria-pressed="false"]')).toHaveLength(7);
    expect(container.textContent).toContain("Custom");
    expect(container.textContent).toContain("Claude colours with the Sagax layout");
  });

  it("leaves mixed pairs unchecked until a tile is confirmed", async () => {
    act(() => {
      applyInterfacePreset("grok");
      chooseSkin("atelier", false);
      setConversationHeader("title");
    });
    renderAt(1280);
    expect(checked()).toBeUndefined();
    expect(container.textContent).toContain(`Atelier colours with the ${findFamily("reference")!.name} layout`);
    expect(readSkin()).toBe("atelier");
    const opener = tile("reference")!;
    opener.focus();
    act(() => { opener.click(); });
    expect(document.querySelector("[data-confirm-action]")).toBeTruthy();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(document.querySelector("[data-confirm-action]")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(container.textContent).toContain("Custom");
    expect(readSkin()).toBe("atelier");
    act(() => { opener.click(); });
    expect(readSkin()).toBe("atelier");
    await act(async () => { document.querySelector<HTMLButtonElement>("[data-confirm-action]")!.click(); });
    expect(readSkin()).toBe("reference-light");
    expect(checked()).toBe("reference");
    expect(container.textContent).not.toContain("Custom");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("grok");
  });
});

it("marks the single appearance grid and message bar independently", async () => {
  const { SettingsNews, SettingsDot } = await import("./SettingsNews");
  const { MessageBarRow } = await import("./AppearanceSettings");
  vi.stubGlobal("__APP_VERSION__", "0.8.214");
  const visible = new Map<string, () => void>();
  vi.stubGlobal("IntersectionObserver", class {
    readonly enter: () => void;
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      this.enter = () => callback([{ isIntersecting: true }]);
    }
    observe(row: HTMLElement) {
      if (row.dataset.settingsRow) visible.set(row.dataset.settingsRow, this.enter);
    }
    disconnect() {}
  });
  const show = (page: string) => act(() => root.render(createElement(ConfirmProvider, null,
    createElement(SettingsNews, { page },
      createElement(SettingsDot, { section: "general" }),
      createElement(InterfacePresets), createElement(MessageBarRow)))));
  show("general.appearance");
  expect(container.querySelector('[data-settings-group="theme"] [data-setting-new="interfacePresets"]')).toBeTruthy();
  expect(container.querySelector('[data-settings-row="messageBar"] [data-setting-new="messageBar"]')).toBeTruthy();
  expect(container.querySelectorAll('[data-settings-row="interfacePresets"]')).toHaveLength(1);
  vi.useFakeTimers();
  try {
    visible.get("interfacePresets")!();
    act(() => vi.advanceTimersByTime(1000));
    show("general");
    expect(container.querySelector('[data-setting-new="interfacePresets"]')).toBeNull();
    expect(container.querySelector('[data-setting-new="messageBar"]')).toBeTruthy();
    expect(container.querySelector('[role="img"]:not([data-setting-new])')).toBeTruthy();
    visible.get("messageBar")!();
    act(() => vi.advanceTimersByTime(1000));
    show("general.appearance");
    expect(container.querySelector("[data-setting-new]")).toBeNull();
    expect(container.querySelector('[role="img"]:not([data-setting-new])')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
