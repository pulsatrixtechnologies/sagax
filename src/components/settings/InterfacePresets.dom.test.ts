// @vitest-environment happy-dom
// M-20261217-036, lot P1: the presets screen shows one tile per preset drawn
// with the app's own parts, a check on the worn one, "Custom" once a setting
// moved, and asks before replacing the person's own settings.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
  applyInterfacePreset("sagax");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  render();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const tiles = () => [...container.querySelectorAll("[data-preset-tile]")].map((tile) => tile.getAttribute("data-preset-tile"));
const checkOn = () => container.querySelector("[data-preset-tile][data-preset-worn]")?.getAttribute("data-preset-tile");
const customBadge = () => container.querySelector("[data-presets-custom]");

describe("the presets screen", () => {
  it("shows the five tiles and the check on the worn preset", () => {
    expect(wornInterfacePreset()).toBe("sagax");
    expect(tiles()).toEqual(["sagax", "claude", "grok", "duet", "dots"]);
    expect(checkOn()).toBe("sagax");
    expect(customBadge()).toBeNull();
  });

  it("clicking a tile applies the preset through applyInterfacePreset", () => {
    act(() => { (container.querySelector('[data-preset-tile="claude"]') as HTMLButtonElement).click(); });
    expect(localStorage.getItem(INTERFACE_LAYOUT_KEY)).toBe("claude");
    expect(readSkin().startsWith("claude-")).toBe(true);
    expect(checkOn(), "the check follows the worn preset").toBe("claude");
    expect(customBadge()).toBeNull();
  });

  it("shows Custom once a setting moved, with no check on any tile", () => {
    setConversationHeader("title");
    render();
    expect(customBadge()).not.toBeNull();
    expect(checkOn()).toBeUndefined();
  });

  it("asks before replacing custom settings, and applies only on confirm", async () => {
    setConversationHeader("title");
    render();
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
