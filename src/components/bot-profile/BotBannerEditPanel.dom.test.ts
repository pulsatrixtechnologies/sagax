// @vitest-environment happy-dom
// #5598: at a 1440 px tall window the banner edit panel must keep a real
// maxHeight (and overflow-y-auto) so Generate and Reset stay reachable.
import { act, createElement, createRef, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { BANNER_EDIT_PANEL_MAX_HEIGHT, BotBannerEditPanel } from "./BotBannerEditPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = { id: "nimbus", name: "Nimbus", color: "green" } as unknown as Bot;

describe("BotBannerEditPanel height (#5598)", () => {
  let host: HTMLDivElement;
  let root: Root;
  let anchor: HTMLButtonElement;
  let anchorRef: RefObject<HTMLElement | null>;
  const restore = { innerHeight: window.innerHeight, innerWidth: window.innerWidth };

  beforeEach(() => {
    setLocale("en");
    Object.assign(window, { innerHeight: 1440, innerWidth: 1280 });
    host = document.createElement("div");
    document.body.append(host);
    anchor = document.createElement("button");
    anchor.textContent = "Edit banner";
    document.body.append(anchor);
    // Banner edit control near the top of the page (Share/Close row).
    anchor.getBoundingClientRect = () => ({
      top: 48, bottom: 80, left: 1100, right: 1132, width: 32, height: 32, x: 1100, y: 48, toJSON: () => ({}),
    });
    anchorRef = createRef();
    (anchorRef as { current: HTMLElement | null }).current = anchor;
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    anchor.remove();
    Object.assign(window, restore);
    setLocale("en");
  });

  it("passes a bounded maxHeight into AnchoredPopover and keeps overflow-y-auto so Generate and Reset stay reachable", async () => {
    await act(async () => {
      root.render(createElement(BotBannerEditPanel, {
        bot,
        open: true,
        onOpenChange: () => {},
        anchorRef,
        onPatch: () => {},
        imageGenConfigured: true,
      }));
    });
    const panel = document.querySelector<HTMLElement>("[data-bot-banner-panel]")!;
    expect(panel, "the banner edit panel").not.toBeNull();
    expect(panel.parentElement).toBe(document.body);
    expect(panel.className).toMatch(/\boverflow-y-auto\b/);
    // Without a real maxHeight prop, AnchoredPopover would set style.maxHeight
    // to the full room below the trigger (~1350 px at 1440), overriding the
    // CSS 560 px ceiling and letting the panel grow past a useful height.
    const maxHeight = Number.parseFloat(panel.style.maxHeight);
    expect(maxHeight).toBeGreaterThan(0);
    expect(maxHeight).toBeLessThanOrEqual(BANNER_EDIT_PANEL_MAX_HEIGHT);
    expect(panel.querySelector("[data-bot-banner-section=generate]"), "Generate section").not.toBeNull();
    expect(panel.querySelector("[data-bot-banner-reset]"), "Reset").not.toBeNull();
  });

  it("still caps to the remaining room when the trigger sits lower than the panel's own ceiling", async () => {
    anchor.getBoundingClientRect = () => ({
      top: 1200, bottom: 1232, left: 1100, right: 1132, width: 32, height: 32, x: 1100, y: 1200, toJSON: () => ({}),
    });
    await act(async () => {
      root.render(createElement(BotBannerEditPanel, {
        bot,
        open: true,
        onOpenChange: () => {},
        anchorRef,
        onPatch: () => {},
        imageGenConfigured: true,
      }));
    });
    const panel = document.querySelector<HTMLElement>("[data-bot-banner-panel]")!;
    const maxHeight = Number.parseFloat(panel.style.maxHeight);
    // room below: 1440 - 1232 - gap(6) - margin(8) = 194; above is larger so it may flip
    expect(maxHeight).toBeGreaterThan(0);
    expect(maxHeight).toBeLessThanOrEqual(BANNER_EDIT_PANEL_MAX_HEIGHT);
    expect(panel.dataset.side === "top" || maxHeight <= 194).toBe(true);
  });
});
