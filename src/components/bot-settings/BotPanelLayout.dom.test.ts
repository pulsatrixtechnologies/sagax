// @vitest-environment happy-dom
// The bot panel's sections and round buttons in the person's order, without
// the hidden ones, and the Customize mode that arranges them in place
// (M-20261203-037): a bar with the handle, Move up, Move down and the eye on
// each section; the section itself takes no click or focus while it is moved;
// Save keeps the order, Cancel drops it; the keys step among what is drawn.
import { bar, barButton, key, press, touch } from "../ui-customize/customize-driver.fixture";
import { UiCustomizeChrome } from "../ui-customize";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
      // a section that draws nothing is still set in the mode, from the trays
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
  flushSync(() => root.render(h(ConfirmProvider, null, h(UiCustomizeProvider, null, h(Panel), h(UiCustomizeChrome)))));
}
const sections = () => [...host.querySelectorAll<HTMLElement>("[data-s]")].map((node) => node.getAttribute("data-s"));
const buttons = () => [...host.querySelectorAll<HTMLElement>("[data-bot-panel-buttons] button")].map((node) => node.textContent);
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
    expect(host.querySelector("[data-ui-edit]")).toBeNull();
    expect(bar()).toBeNull();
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

  it("opens one bar on the section touched, moves it with Move up and Move down, keeps the focus, and Save keeps it", async () => {
    mount();
    flushSync(() => api!.begin());
    const list = ["routines", "suggestions", "voiceChat", "taskList", "remoteSessions", "permissions"];
    const drawn = [...host.querySelectorAll<HTMLElement>("[data-ui-edit][data-ui-zone=botPanelSections]")];
    expect(drawn.map((node) => node.dataset.uiMovable)).toEqual(list);
    for (const id of list) {
      touch(id);
      expect(document.querySelectorAll("[data-ui-customize-bar]")).toHaveLength(1);
      expect(barButton("grip")).not.toBeNull();
      expect(barButton("eye")).not.toBeNull();
      expect(barButton("up")!.getAttribute("aria-disabled")).toBe(String(id === list[0]));
      expect(barButton("down")!.getAttribute("aria-disabled")).toBe(String(id === list.at(-1)));
    }
    touch("voiceChat");
    expect(barButton("eye")!.getAttribute("aria-label")).toBe("Hide Voice chat");
    expect(barButton("up")!.getAttribute("aria-label")).toBe("Move Voice chat up");

    touch("taskList");
    barButton("up")!.focus();
    click(barButton("up"));
    await frame();
    expect(sections()).toEqual(["routines", "suggestions", "taskList", "voiceChat"]);
    // the bar stays on the section, and the focus on the button that moved it
    expect(bar()!.dataset.uiCustomizeBar).toBe("taskList");
    expect(document.activeElement).toBe(barButton("up"));
    // the store holds nothing until Save: Tasks stays after Voice chat
    expect(botPanelSectionOrder(getUiLayout().zones.botPanelSections).indexOf("taskList")).toBe(5);
    press("remoteSessions", "eye");
    flushSync(() => api!.save());
    const saved = getUiLayout().zones.botPanelSections;
    // Computer and the folder section, not drawn here, kept their places: the step went over them
    expect(botPanelSectionOrder(saved).slice(0, 6)).toEqual(["routines", "suggestions", "computer", "desktopFolders", "taskList", "voiceChat"]);
    expect(saved.hidden).toEqual(["remoteSessions"]);
    expect(host.querySelector("[data-ui-edit]")).toBeNull();
  });

  it("hides and shows Suggested and Permissions through their shared visibility switches", async () => {
    mount();
    click(host.querySelector("[data-suggestions-hide]"));
    flushSync(() => api!.begin());

    for (const [id, label] of [["suggestions", "Suggested"], ["permissions", "Permissions"]]) {
      touch(id!);
      expect(barButton("eye")!.getAttribute("aria-label")).toBe(`Show ${label}`);
      expect(sections()).not.toContain(id);
      click(barButton("eye"));
      expect(sections()).toContain(id);
      await vi.waitFor(() => expect(barButton("eye")!.getAttribute("aria-label")).toBe(`Hide ${label}`));
      click(barButton("eye"));
      expect(sections()).not.toContain(id);
      await frame();
      click(barButton("eye"));
    }

    flushSync(() => api!.save());
    expect(sections()).toEqual(["routines", "suggestions", "voiceChat", "taskList", "permissions"]);
    expect(getUiLayout().zones.botPanelSections).toEqual(defaultUiLayout().zones.botPanelSections);
  });

  it("Cancel drops the draft", () => {
    mount();
    flushSync(() => api!.begin());
    press("voiceChat", "eye");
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
      h(BotPanelSections, { offered: { dotsContact: pills, dotsProfile: h("p", null, "Profile") } }), h(Probe), h(UiCustomizeChrome)))));
    flushSync(() => api!.begin());
    key("dotsChannels", "ArrowLeft");
    expect(buttons()).toEqual(["Channels", "Call"]);
    press("dotsChannels", "eye");
    press("dotsContact", "up");
    flushSync(() => api!.save());
    expect(buttons()).toEqual(["Call"]);
    expect(getUiLayout().zones.botPanelSections.order[0]).toBe("dotsContact");
  });

  it("moves a head button with the arrow keys, among the buttons drawn; Close closes nothing while it is set", async () => {
    mount();
    flushSync(() => api!.begin());
    click(host.querySelector("[data-close]"));
    expect(closed).toBe(0);
    key("close", "ArrowLeft");
    await frame();
    expect(buttons()).toEqual(["Gear", "Close", "Share"]);
    press("gear", "eye");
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
