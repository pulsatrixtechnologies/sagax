// @vitest-environment happy-dom
// M-20261217-036, lot P1: the presets screen shows one tile per preset drawn
// with the app's own parts, a check on the worn one, "Custom" once a setting
// moved, and asks before replacing the person's own settings.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import en from "@/locales/en.json";
import fr from "@/locales/fr.json";
import { ConfirmProvider } from "../ConfirmProvider";
import { InterfacePresets } from "./InterfacePresets";
import { setConversationHeader } from "@/lib/conversation-header";
import { INTERFACE_LAYOUT_KEY } from "@/lib/interface-layout";
import { applyInterfacePreset, wornInterfacePreset } from "@/lib/interface-presets";
import { readSkin } from "@/lib/skins";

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

const tiles = () => [...container.querySelectorAll("[data-preset-tile]")].map((tile) => tile.getAttribute("data-preset-tile"));
const tileNames = () => [...container.querySelectorAll("[data-preset-tile]")].map((tile) => tile.textContent?.trim());
const checkOn = () => container.querySelector("[data-preset-tile][data-preset-worn]")?.getAttribute("data-preset-tile");
const customBadge = () => container.querySelector("[data-presets-custom]");
const PRESET_IDS = ["sagax", "claude", "grok", "duet", "dots"] as const;
type PresetNameKey = `settings.presets.${(typeof PRESET_IDS)[number]}`;
const presetKey = (id: (typeof PRESET_IDS)[number]): PresetNameKey => `settings.presets.${id}`;
const PRESET_NAMES = PRESET_IDS.map((id) => en[presetKey(id)]);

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

describe("the presets screen", () => {
  it("shows the four desktop tiles and the check on the worn preset, the phone-only one kept off", () => {
    expect(wornInterfacePreset()).toBe("sagax");
    expect(tiles()).toEqual(["sagax", "claude", "grok", "dots"]);
    expect(PRESET_NAMES[0]).toBe("Sagax");
    expect(PRESET_NAMES.slice(1).every((name) => name.startsWith("Inspired by "))).toBe(true);
    expect(PRESET_IDS.slice(1).every((id) => fr[presetKey(id)].startsWith("Inspiré de "))).toBe(true);
    expect(tileNames()).toEqual([PRESET_NAMES[0], PRESET_NAMES[1], PRESET_NAMES[2], PRESET_NAMES[4]]);
    expect(checkOn()).toBe("sagax");
    expect(customBadge()).toBeNull();
  });

  it("on the phone every preset shows, the phone-only one beside the others (#8729)", () => {
    renderAt(390);
    expect(tiles()).toEqual(["sagax", "claude", "grok", "duet", "dots"]);
    expect(tileNames()).toEqual(PRESET_NAMES);
  });

  it("a person wearing the phone-only preset keeps the stored choice, sees no tile and the default layout row on the desktop", () => {
    act(() => { applyInterfacePreset("duet"); });
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("duet");
    renderAt(1280);
    expect(tiles()).not.toContain("duet");
    expect(checkOn()).toBeUndefined();
    expect(container.querySelector("[data-pill-select]")?.textContent).toContain(PRESET_NAMES[0]);
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("duet");
    renderAt(390);
    expect(tiles()).toContain("duet");
    expect(checkOn()).toBe("duet");
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("duet");
  });

  it("puts the check beside the name and a line under the tiles", () => {
    const wornTile = container.querySelector("[data-preset-worn]")!;
    const check = wornTile.querySelector("svg");
    expect(check?.parentElement?.textContent, "the check sits beside the name").toContain("Sagax");
    expect(check?.closest("[class*='absolute']"), "the check is not laid over the miniature").toBeNull();
    expect(container.querySelector("[data-presets-note]")?.textContent).toBe(
      "One click changes the look of the whole app: its theme and the settings that go with it. You can still change each setting below.",
    );
    act(() => { setConversationHeader("title"); });
    expect(container.querySelector("[data-presets-note]")?.textContent).toBe(
      "Custom · You changed a setting after the preset. A click on a tile puts its settings back.",
    );
  });

  it("the layout row reads the same names as the tiles", () => {
    act(() => { (container.querySelector("[data-pill-select]") as HTMLButtonElement).click(); });
    const options = [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent?.trim());
    expect(options).toEqual([PRESET_NAMES[0], PRESET_NAMES[1], PRESET_NAMES[2], PRESET_NAMES[4]]);
  });

  it("clicking a tile applies the preset through applyInterfacePreset", () => {
    act(() => { (container.querySelector('[data-preset-tile="claude"]') as HTMLButtonElement).click(); });
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("claude");
    expect(readSkin().startsWith("claude-")).toBe(true);
    expect(checkOn(), "the check follows the worn preset").toBe("claude");
    expect(customBadge()).toBeNull();
  });

  it("shows Custom once a setting moved, with no check on any tile", () => {
    act(() => { setConversationHeader("title"); });
    expect(wornInterfacePreset()).toBe("customized");
    expect(customBadge()).not.toBeNull();
    expect(checkOn()).toBeUndefined();
  });

  it("asks before replacing custom settings, and applies only on confirm", async () => {
    act(() => { setConversationHeader("title"); });
    expect(customBadge(), "the screen follows the setting while it stays open").not.toBeNull();
    act(() => { (container.querySelector('[data-preset-tile="grok"]') as HTMLButtonElement).click(); });
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog, "the question comes first").not.toBeNull();
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).not.toBe("grok");
    const confirmButton = dialog!.querySelector("[data-confirm-action]") as HTMLButtonElement;
    await act(async () => { confirmButton.click(); });
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("grok");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });
});
