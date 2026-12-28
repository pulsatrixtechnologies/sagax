// @vitest-environment happy-dom
// Research belongs to Inspired by Claude alone (#8701): a saved layout that
// holds it must not bring it up in the other layouts' Customize mode.
import { createElement, useEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { hideInZone, placeComposerResearch } from "@/lib/ui-layout/draft";
import { defaultUiLayout, getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { ConfirmProvider } from "../ConfirmProvider";
import { UiCustomizeChrome } from "./UiCustomizeChrome";
import { UiCustomizeProvider, useUiCustomize, type UiCustomizeApi } from "./UiCustomizeMode";

let root: Root;
let api: UiCustomizeApi;
function Probe() {
  api = useUiCustomize();
  const { begin } = api;
  useEffect(() => { begin(); }, []);
  return null;
}
function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(ConfirmProvider, null,
    createElement(UiCustomizeProvider, null, createElement(Probe), createElement(UiCustomizeChrome)))));
  flushSync(() => undefined);
}
const restorable = () => [...document.querySelectorAll("[data-ui-customize-restore]")].map((node) => node.getAttribute("data-ui-customize-restore"));

afterEach(() => {
  flushSync(() => root.unmount());
  document.body.innerHTML = "";
  interfaceLayoutChoice.set("sagax");
  resetUiLayoutStoreForTests();
});

describe("a saved Research in the Customize mode", () => {
  it.each(["sagax", "grok", "dots"] as const)("is not offered back in %s, and stays saved", async (layout) => {
    interfaceLayoutChoice.set(layout);
    setUiLayout(hideInZone(defaultUiLayout(), "composerBar", "research"));
    mount();
    await new Promise((resolve) => setTimeout(resolve));
    expect(restorable()).toEqual([]);
    flushSync(() => api.save());
    expect(getUiLayout().zones.composerBar.hidden).toEqual(["research"]);
  });

  it("is offered back in Inspired by Claude", async () => {
    interfaceLayoutChoice.set("claude");
    setUiLayout(hideInZone(defaultUiLayout(), "composerBar", "research"));
    mount();
    await new Promise((resolve) => setTimeout(resolve));
    expect(restorable()).toEqual(["research"]);
  });

  it("is stepped over by the arrow keys elsewhere", async () => {
    setUiLayout(placeComposerResearch(defaultUiLayout()));
    mount();
    await new Promise((resolve) => setTimeout(resolve));
    flushSync(() => api.nudge("composerBar", "plus", 1));
    expect(api.draft.zones.composerBar.order.indexOf("plus")).toBeGreaterThanOrEqual(api.draft.zones.composerBar.left!);
  });
});

it("offers every movable piece in the split layout, suggestions and calendar entries in the others, and saves positions on Save", async () => {
  interfaceLayoutChoice.set("grok");
  mount();
  await new Promise(resolve => setTimeout(resolve));
  const positions = () => document.querySelectorAll<HTMLSelectElement>("[data-piece-position]");
  expect(positions()).toHaveLength(14);
  const select = positions()[0]!;
  select.value = "end";
  flushSync(() => select.dispatchEvent(new Event("change", { bubbles: true })));
  flushSync(() => api.save());
  flushSync(() => api.begin());
  expect(positions()[0]?.value).toBe("end");
  flushSync(() => interfaceLayoutChoice.set("dots"));
  expect([...positions()].map(select => select.dataset.piecePosition)).toEqual(["followUpSuggestions", "routineCalendarView", "calendarWaits", "calendarCheckBacks", "dockQuestions", "bannerDeny", "triggerFolders"]);
  expect([...positions()[6]!.options].map(option => option.value)).toEqual(["start", "end", "hidden"]);
  for (const control of [...positions()].slice(1, 6)) {
    expect([...control.options].map(option => option.value)).toEqual(["start", "hidden"]);
  }
  expect(positions()[1]?.value).toBe("hidden");
  flushSync(() => api.position("routineCalendarView", "start"));
  flushSync(() => api.position("calendarWaits", "hidden"));
  flushSync(() => api.position("bannerDeny", "hidden"));
  flushSync(() => api.save());
  flushSync(() => api.begin());
  expect([...positions()].slice(1).map(control => control.value)).toEqual(["start", "hidden", "start", "hidden", "hidden", "start"]);
  flushSync(() => api.position("routineCalendarView", "hidden"));
  flushSync(() => api.position("calendarWaits", "start"));
  flushSync(() => api.position("bannerDeny", "start"));
  flushSync(() => api.save());
});

it("shows keyboard focus on each position choice (#10096)", async () => {
  interfaceLayoutChoice.set("grok");
  mount();
  await new Promise(resolve => setTimeout(resolve));
  const selects = [...document.querySelectorAll("[data-piece-position]")];
  expect(selects).toHaveLength(14);
  for (const select of selects) {
    expect([...select.classList]).toEqual(expect.arrayContaining(["focus-visible:ring-2", "focus-visible:ring-focus"]));
    // `inset` is also a theme colour here: ring-inset would paint the ring in it, unseen
    expect(select.className).not.toContain("ring-inset");
  }
});

it("keeps a hidden model saved in Grok and offers it again in Claude", async () => {
  interfaceLayoutChoice.set("grok");
  setUiLayout(hideInZone(defaultUiLayout(), "composerBar", "model"));
  mount();
  await new Promise((resolve) => setTimeout(resolve));
  expect(restorable()).toEqual([]);
  flushSync(() => interfaceLayoutChoice.set("claude"));
  expect(restorable()).toEqual(["model"]);
  flushSync(() => api.save());
  expect(getUiLayout().zones.composerBar.hidden).toEqual(["model"]);
});

it("steps over the absent model when moving the context toward the field in Grok", async () => {
  interfaceLayoutChoice.set("grok");
  mount();
  await new Promise((resolve) => setTimeout(resolve));
  flushSync(() => api.nudge("composerBar", "context", -1));
  expect(api.draft.zones.composerBar.left).toBe(2);
});

const click = (selector: string) => flushSync(() => document.querySelector<HTMLButtonElement>(selector)!.click());

it("keeps many hidden items scrollable below the reset confirmation (#10745)", async () => {
  let layout = defaultUiLayout();
  let hidden = 0;
  for (const zone of ["conversationHeader", "composerBar"] as const) {
    const ids = zone === "composerBar" ? ["plus", "voice", "context", "model"] : layout.zones[zone].order;
    for (const id of ids) layout = hideInZone(layout, zone, id);
    hidden += layout.zones[zone].hidden.length;
  }
  setUiLayout(layout);
  mount();
  await new Promise(resolve => setTimeout(resolve));
  expect(hidden).toBeGreaterThanOrEqual(10);
  expect(restorable()).toHaveLength(hidden);
  click("[data-ui-customize-reset]");
  const layer = (selector: string) => Number(document.querySelector(selector)!.className.match(/\bz-\[?(\d+)/)?.[1]);
  expect(layer("[data-ui-customize-chrome]")).toBeLessThan(layer("[data-modal-overlay]"));
  const tray = document.querySelector("[data-ui-customize-hidden]")!;
  expect(tray.className).toContain("max-h-");
  expect(tray.className).toContain("overflow-y-auto");
  click("[data-confirm-action]");
  await new Promise(resolve => setTimeout(resolve));
  expect(restorable()).toEqual([]);
});

it("restores hidden suggestions in the Dots draft after confirmation (#10748)", async () => {
  interfaceLayoutChoice.set("dots");
  mount();
  await new Promise(resolve => setTimeout(resolve));
  flushSync(() => api.position("followUpSuggestions", "end"));
  const position = () => document.querySelector<HTMLSelectElement>('[data-piece-position="followUpSuggestions"]')!.value;
  expect(position()).toBe("end");
  click("[data-ui-customize-reset]");
  click("[data-confirm-action]");
  await new Promise(resolve => setTimeout(resolve));
  expect(position()).toBe("hidden");
});

it("uses the column's Scheduled label when restoring the hidden place", async () => {
  const { t } = await import("@/lib/i18n");
  interfaceLayoutChoice.set("claude");
  setUiLayout(hideInZone(defaultUiLayout(), "places", "routines"));
  mount();
  await new Promise((resolve) => setTimeout(resolve));
  expect(document.querySelector('[data-ui-customize-restore="routines"]')?.closest("li")?.textContent)
    .toContain(t("sidebar.places.scheduled"));
});

it.each(["sagax", "grok", "claude", "dots"] as const)("offers hidden palette and preset controls back in %s", async (layout) => {
  interfaceLayoutChoice.set(layout);
  const draft = hideInZone(defaultUiLayout(), "appearanceChoices", "classicPalette");
  setUiLayout(hideInZone(draft, "appearanceChoices", "interfacePresets"));
  mount();
  await new Promise(resolve => setTimeout(resolve));
  expect(restorable()).toEqual(expect.arrayContaining(["classicPalette", "interfacePresets"]));
});

it("moves the active toolbar into a new dialog and back when it closes", async () => {
  mount();
  const dialog = document.body.appendChild(document.createElement("dialog"));
  dialog.showModal();
  const toolbar = "[data-ui-customize-toolbar]";
  await vi.waitFor(() => expect(dialog.querySelector(toolbar)).toBeTruthy());
  dialog.close();
  await vi.waitFor(() => expect(document.querySelector(toolbar)?.closest("dialog")).toBeNull());
  expect(document.querySelector(toolbar)).toBeTruthy();
});
