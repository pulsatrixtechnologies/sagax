// @vitest-environment happy-dom
// The bot panel's sections and round buttons in the person's order, without
// the hidden ones, and the Customize mode that arranges them in place
// (M-20261203-037): a bar with the handle, Move up, Move down and the eye on
// each section; the section itself takes no click or focus while it is moved;
// Save keeps the order, Cancel drops it; the keys step among what is drawn.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { setShowPermissions, setShowSuggestions, useShowPermissions, useShowSuggestions } from "@/lib/panel-visibility";
import { hideInZone } from "@/lib/ui-layout/draft";
import { defaultUiLayout, getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { botPanelSectionOrder } from "@/lib/ui-layout/bot-panel-order";
import { PANEL_BUTTONS } from "@/lib/ui-layout/types";
import { ConfirmProvider } from "../ConfirmProvider";
import { UiCustomizeProvider, useUiCustomize, type UiCustomizeApi } from "../ui-customize/UiCustomizeMode";
import { BotPanelHeadButtons, BotPanelSections } from "./BotPanelLayout";

const h = createElement;
let api: UiCustomizeApi | null = null;
function Probe() {
  api = useUiCustomize();
  return null;
}

let closed = 0;
function Panel() {
  const suggestions = useShowSuggestions();
  const permissions = useShowPermissions();
  return h("div", null,
    h(BotPanelHeadButtons, { offered: {
      gear: h("button", { type: "button", "data-gear": "" }, "Gear"),
      share: h("button", { type: "button", "data-share": "" }, "Share"),
      close: h("button", { type: "button", "data-close": "", onClick: () => { closed += 1; } }, "Close"),
    } }),
    h(BotPanelSections, { offered: {
      routines: h("section", { "data-s": "routines" }, h("button", { type: "button" }, "A routine")),
      suggestions: suggestions ? h("section", { "data-s": "suggestions" },
        h("button", { type: "button", "data-suggestions-hide": "", onClick: () => setShowSuggestions(false) }, "Hide")) : null,
      voiceChat: h("section", { "data-s": "voiceChat" }, "Voice"),
      taskList: h("section", { "data-s": "taskList" }, "Tasks"),
      // a section that draws nothing still gets its bar in the mode
      remoteSessions: null,
      permissions: permissions ? h("section", { "data-s": "permissions" }, "Permissions") : null,
    } }),
    h(Probe),
  );
}

let host: HTMLDivElement;
let root: Root;
function mount() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(h(ConfirmProvider, null, h(UiCustomizeProvider, null, h(Panel)))));
}
const sections = () => [...host.querySelectorAll<HTMLElement>("[data-s]")].map((node) => node.getAttribute("data-s"));
const buttons = () => [...host.querySelectorAll<HTMLElement>("[data-bot-panel-buttons] button:not([data-ui-movable-hide])")].map((node) => node.textContent);
const click = (node: Element | null) => flushSync(() => (node as HTMLElement).click());
const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

beforeEach(() => {
  setLocale("en");
  resetUiLayoutStoreForTests();
  setShowSuggestions(true);
  setShowPermissions(false);
  closed = 0;
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  resetUiLayoutStoreForTests();
});

describe("bot panel sections and buttons in the person's layout (M-20261203-037)", () => {
  it("draws today's order with nothing hidden, and no edit chrome outside the mode", () => {
    mount();
    expect(sections()).toEqual(["routines", "suggestions", "voiceChat", "taskList"]);
    expect(buttons()).toEqual(["Gear", "Share", "Close"]);
    expect(host.querySelector("[data-ui-movable-block]")).toBeNull();
    expect(host.querySelector("[data-ui-movable-step]")).toBeNull();
    // each element still wears its ids, for the right click that opens the mode
    expect(host.querySelector('[data-ui-zone="botPanelSections"][data-ui-movable="voiceChat"]')).not.toBeNull();
    expect(host.querySelector("[data-bot-panel-sections]")?.getAttribute("data-ui-customize-zone")).toBe("botPanelSections");
    expect(host.querySelector("[data-bot-panel-buttons]")?.getAttribute("data-ui-customize-zone")).toBe("botPanelButtons");
  });

  it("leaves out what the person hid and follows their order", () => {
    let layout = hideInZone(defaultUiLayout(), "botPanelSections", "voiceChat");
    layout = hideInZone(layout, "botPanelSections", "routines");
    layout = hideInZone(layout, "botPanelButtons", "share");
    layout = { ...layout, zones: { ...layout.zones, botPanelButtons: { ...layout.zones.botPanelButtons, order: ["close", "gear"] } } };
    setUiLayout(layout);
    mount();
    expect(sections()).toEqual(["suggestions", "taskList"]);
    expect(buttons()).toEqual(["Close", "Gear"]);
  });

  it("gives every section a bar in the mode, moves it with Move up and Move down, keeps the focus on it, and Save keeps it", async () => {
    mount();
    flushSync(() => api!.begin());
    const bars = [...host.querySelectorAll<HTMLElement>("[data-ui-movable-block]")];
    expect(bars.map((bar) => bar.getAttribute("data-ui-movable"))).toEqual(["routines", "suggestions", "voiceChat", "taskList", "remoteSessions", "permissions"]);
    // the section takes no click and no focus while it is moved
    expect(bars[0]!.querySelector("[data-ui-movable-body]")?.hasAttribute("inert")).toBe(true);
    // The boundary movement buttons remain present and disabled.
    for (const bar of bars) {
      expect(bar.querySelector("[data-ui-movable-handle]")).not.toBeNull();
      expect(bar.querySelectorAll("[data-ui-movable-step]")).toHaveLength(2);
      expect(bar.querySelectorAll("[data-ui-movable-hide], [data-ui-movable-show]")).toHaveLength(1);
    }
    expect((bars[0]!.querySelector('[data-ui-movable-step="up"]') as HTMLButtonElement).disabled).toBe(true);
    expect((bars.at(-1)!.querySelector('[data-ui-movable-step="down"]') as HTMLButtonElement).disabled).toBe(true);
    const voiceEye = bars[2]!.querySelector('[data-ui-movable-hide][aria-label="Hide Voice chat"]');
    expect(voiceEye?.querySelector("svg.lucide-eye-off")).toBeInstanceOf(SVGElement);
    expect(bars[2]!.querySelector('[data-ui-movable-step="up"]')?.getAttribute("aria-label")).toBe("Move Voice chat up");

    click(bars[3]!.querySelector('[data-ui-movable-step="up"]'));
    await frame();
    expect(sections()).toEqual(["routines", "suggestions", "taskList", "voiceChat"]);
    // the focus moved with the section, on the button that moved it
    expect(document.activeElement?.closest("[data-ui-movable]")?.getAttribute("data-ui-movable")).toBe("taskList");
    expect(document.activeElement?.getAttribute("data-ui-movable-step")).toBe("up");
    // the store holds nothing until Save: Tasks stays after Voice chat
    expect(botPanelSectionOrder(getUiLayout().zones.botPanelSections).indexOf("taskList")).toBe(5);
    click(host.querySelector('[data-ui-movable="remoteSessions"] [data-ui-movable-hide]'));
    flushSync(() => api!.save());
    const saved = getUiLayout().zones.botPanelSections;
    // Computer and the folder section, not drawn here, kept their places: the step went over them
    expect(botPanelSectionOrder(saved).slice(0, 6)).toEqual(["routines", "suggestions", "computer", "desktopFolders", "taskList", "voiceChat"]);
    expect(saved.hidden).toEqual(["remoteSessions"]);
    expect(host.querySelector("[data-ui-movable-block]")).toBeNull();
  });

  it("hides and shows Suggested and Permissions through their shared visibility switches", () => {
    mount();
    click(host.querySelector("[data-suggestions-hide]"));
    flushSync(() => api!.begin());

    for (const [id, label] of [["suggestions", "Suggested"], ["permissions", "Permissions"]]) {
      const block = host.querySelector(`[data-ui-movable-block][data-ui-movable="${id}"]`)!;
      const eye = block.querySelector("[data-ui-movable-show]");
      expect(eye?.getAttribute("aria-label")).toBe(`Show ${label}`);
      expect(eye?.querySelector("svg.lucide-eye")).toBeInstanceOf(SVGElement);
      expect(sections()).not.toContain(id);
      click(eye);
      expect(sections()).toContain(id);
      expect(block.querySelector("[data-ui-movable-hide]")).toBe(eye);
      expect(eye?.getAttribute("aria-label")).toBe(`Hide ${label}`);
      expect(eye?.querySelector("svg.lucide-eye-off")).toBeInstanceOf(SVGElement);
      click(eye);
      expect(sections()).not.toContain(id);
      expect(block.querySelector("[data-ui-movable-show]")).toBe(eye);
      click(eye);
    }

    flushSync(() => api!.save());
    expect(sections()).toEqual(["routines", "suggestions", "voiceChat", "taskList", "permissions"]);
    expect(getUiLayout().zones.botPanelSections).toEqual(defaultUiLayout().zones.botPanelSections);
  });

  it("Cancel drops the draft", () => {
    mount();
    flushSync(() => api!.begin());
    click(host.querySelector('[data-ui-movable="voiceChat"] [data-ui-movable-hide]'));
    expect(sections()).not.toContain("voiceChat");
    flushSync(() => api!.cancel());
    expect(sections()).toEqual(["routines", "suggestions", "voiceChat", "taskList"]);
    expect(getUiLayout()).toEqual(defaultUiLayout());
  });

  it("keeps nested pill controls usable while the Dots group itself moves", () => {
    mount();
    const pills = h(BotPanelHeadButtons, { pills: true, offered: {
      dotsCall: h("button", null, "Call"),
      dotsChannels: h("button", null, "Channels"),
    } });
    flushSync(() => root.render(h(ConfirmProvider, null, h(UiCustomizeProvider, null,
      h(BotPanelSections, { offered: { dotsContact: pills, dotsProfile: "Profile" } }), h(Probe)))));
    flushSync(() => api!.begin());
    const contact = host.querySelector('[data-ui-movable="dotsContact"]')!;
    const channels = contact.querySelector<HTMLElement>('[data-ui-movable="dotsChannels"]')!;
    expect(channels.closest("[inert]")).toBeNull();
    expect(channels.querySelector("[inert] button")).not.toBeNull();
    flushSync(() => channels.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(buttons()).toEqual(["Channels", "Call"]);
    click(contact.querySelector('[data-ui-movable-hide="dotsChannels"]'));
    click(contact.querySelector('[data-ui-movable-step="up"]'));
    flushSync(() => api!.save());
    expect(buttons()).toEqual(["Call"]);
    expect(getUiLayout().zones.botPanelSections.order[0]).toBe("dotsContact");
  });

  it("moves a head button with the arrow keys, among the buttons drawn; Close is inert while it is moved", async () => {
    mount();
    flushSync(() => api!.begin());
    const close = host.querySelector<HTMLElement>('[data-ui-zone="botPanelButtons"][data-ui-movable="close"]')!;
    // inert: a press reaches nothing inside while the button is moved
    expect(close.querySelector("[inert] [data-close]")).not.toBeNull();
    flushSync(() => close.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    await frame();
    expect(buttons()).toEqual(["Gear", "Close", "Share"]);
    expect(document.activeElement?.getAttribute("data-ui-movable")).toBe("close");
    click(host.querySelector('[data-ui-movable="gear"] [data-ui-movable-hide]'));
    expect(buttons()).toEqual(["Close", "Share"]);
    flushSync(() => api!.save());
    // the whole saved order less the hidden gear, not an inline copy: a head
    // button the panel grew since (#11083) belongs to the expectation without
    // an edit here; this test's panel offers no dot button, and the order the
    // arrow keys left is the default one with gear and share exchanged
    const order = PANEL_BUTTONS.filter((id) => id !== "gear");
    [order[0], order[1]] = [order[1], order[0]];
    expect(getUiLayout().zones.botPanelButtons).toEqual({ order, hidden: ["gear"] });
    click(host.querySelector("[data-close]"));
    expect(closed).toBe(1);
  });
});
