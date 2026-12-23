// @vitest-environment happy-dom
// The jump-to-latest pill is a sibling of the composer dock and paints above
// it (z-10 over z-3). The + menu stays inside the dock, so it was covered.
// Opening the menu lifts the dock above the pill; closing puts the dock back.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { COMPOSER_DOCK_MENU_Z, ComposerPlusMenu, setComposerDockMenuLayer, type PlusMenuItem } from "./ComposerControls";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const items: PlusMenuItem[] = [
  { id: "attach", label: "Attach files", icon: null, onSelect: () => {} },
  { id: "model", label: "Model", icon: null, onSelect: () => {} },
];

let host: HTMLDivElement;
let root: Root;

afterEach(() => {
  if (root) act(() => root.unmount());
  host?.remove();
});

describe("the + menu above the jump pill", () => {
  it("lifts the composer dock above the pill while the menu is open, then restores it", () => {
    setLocale("en");
    expect(COMPOSER_DOCK_MENU_Z).toBeGreaterThan(10);
    host = document.createElement("div");
    const dock = document.createElement("div");
    dock.setAttribute("data-composer-dock", "");
    dock.style.zIndex = "3";
    host.append(dock);
    document.body.append(host);
    root = createRoot(dock);
    act(() => root.render(createElement(ComposerPlusMenu, { items, initialOpen: true })));
    expect(dock.style.zIndex).toBe(String(COMPOSER_DOCK_MENU_Z));
    const menu = dock.querySelector("[data-composer-plus-menu]");
    expect(menu).not.toBeNull();

    act(() => root.render(createElement(ComposerPlusMenu, { items, initialOpen: false })));
    // The close plays out; the layer stays only while the menu is mounted.
    act(() => {
      setComposerDockMenuLayer(dock.querySelector<HTMLElement>("[data-composer-plus]"), false);
    });
    expect(dock.style.zIndex).toBe("");
  });
});
