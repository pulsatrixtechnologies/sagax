// The bot panel's sections and head buttons and the message bar's Stop are
// hidden and moved by the person (M-20261203-037): one store, the whole-app
// layout, kept across restarts and devices like the other appearance choices.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { USER_PREFERENCE_KEYS } from "../../../shared/user-preferences";
import { SETTINGS } from "../../../shared/settings-actions";
import {
  botPanelButtonOrder,
  botPanelSectionOrder,
  resetList,
  resetZone,
  stepComposerItem,
  stepInList,
} from "./bot-panel-order";
import { PANEL_TAB_IDS } from "./bot-page-order";
import { hideInZone, restoreInZone } from "./draft";
import { defaultUiLayout, getUiLayout, parseUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "./preference";
import { isHideable } from "./registry";
import { BOT_PANEL_BUTTON_IDS, BOT_PANEL_SECTION_IDS, UI_LAYOUT_KEY } from "./types";

function installMemoryStorage(): void {
  const map = new Map<string, string>();
  const memory = {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(key: string) { return map.has(key) ? map.get(key)! : null; },
    setItem(key: string, value: string) { map.set(key, String(value)); },
    removeItem(key: string) { map.delete(key); },
    key(index: number) { return [...map.keys()][index] ?? null; },
  } satisfies Storage;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memory });
}

describe("bot panel layout (M-20261203-037)", () => {
  beforeEach(() => {
    installMemoryStorage();
    resetUiLayoutStoreForTests();
  });
  afterEach(() => resetUiLayoutStoreForTests());

  it("is today's panel by default: every section and button shown, in today's order, no Stop in the bar", () => {
    const layout = defaultUiLayout();
    expect(botPanelSectionOrder(layout.zones.botPanelSections)).toEqual([
      "routines", "suggestions", "computer", "desktopFolders", "voiceChat", "taskList", "unfinishedWork", "coding", "remoteSessions", "permissions", "provenance",
    ]);
    expect(botPanelButtonOrder(layout.zones.botPanelButtons)).toEqual(["gear", "share", "close"]);
    expect(layout.zones.botPanelSections.hidden).toEqual([]);
    expect(layout.zones.botPanelButtons.hidden).toEqual([]);
    // D-20261204-015: the activity line above the bar holds the Stop
    expect(layout.zones.composerBar.order).toEqual(["plus", "model", "usage", "voice"]);
    expect(layout.zones.composerBar.left).toBe(1);
  });

  it("lives in the one synced layout key a bot can read and change, never a store of its own", () => {
    expect(USER_PREFERENCE_KEYS).toContain(UI_LAYOUT_KEY);
    const spec = SETTINGS.find((setting) => setting.key === "appearance.uiLayout");
    expect(spec?.label).toContain("botPanelSections");
    expect(spec?.label).toContain("botPanelButtons");
    expect(spec?.where).toContain("Bot panel layout");
    expect(SETTINGS.filter((setting) => /botPanelSections|botPanelButtons/.test(setting.label))).toHaveLength(1);
  });

  it("keeps the hidden and moved items across a restart", () => {
    let layout = hideInZone(defaultUiLayout(), "botPanelSections", "voiceChat");
    layout = hideInZone(layout, "botPanelButtons", "share");
    layout = hideInZone(layout, "composerBar", "usage");
    layout = stepInList(layout, "botPanelSections", "taskList", -1, BOT_PANEL_SECTION_IDS);
    setUiLayout(layout);
    // a restart: the store reads the key again
    resetUiLayoutStoreForTests();
    localStorage.setItem(UI_LAYOUT_KEY, JSON.stringify(layout));
    const read = getUiLayout();
    expect(read.zones.botPanelSections.hidden).toEqual(["voiceChat"]);
    expect(botPanelSectionOrder(read.zones.botPanelSections).slice(0, 5)).toEqual(["routines", "suggestions", "computer", "taskList", "desktopFolders"]);
    expect(botPanelButtonOrder(read.zones.botPanelButtons)).toEqual(["gear", "close"]);
    expect(read.zones.composerBar.hidden).toEqual(["usage"]);
    expect(read.zones.composerBar.order).not.toContain("usage");
  });

  it("reads a layout saved before these zones: the panel as today, the bar as saved", () => {
    const saved = JSON.stringify({
      version: 1,
      zones: { composerBar: { order: ["plus", "model", "usage", "voice"], hidden: [], left: 2, usagePlacement: "inBar" } },
    });
    const layout = parseUiLayout(saved);
    expect(layout.zones.botPanelSections).toEqual(defaultUiLayout().zones.botPanelSections);
    expect(layout.zones.botPanelButtons).toEqual(defaultUiLayout().zones.botPanelButtons);
    // + and the model stay left of the field
    expect(layout.zones.composerBar.order).toEqual(["plus", "model", "usage", "voice"]);
    expect(layout.zones.composerBar.left).toBe(2);
  });

  it("hides every section but Suggested and Permissions, which keep their own switch", () => {
    for (const id of BOT_PANEL_SECTION_IDS) {
      expect(isHideable("botPanelSections", id), id).toBe(id !== "suggestions" && id !== "permissions");
    }
    for (const id of BOT_PANEL_BUTTON_IDS) expect(isHideable("botPanelButtons", id), id).toBe(true);
    const start = defaultUiLayout();
    expect(hideInZone(start, "botPanelSections", "suggestions")).toEqual(start);
  });

  it("steps over a neighbour the panel does not draw, so every press moves the item on screen", () => {
    const drawn = ["routines", "suggestions", "voiceChat", "taskList"]; // no Computer card here
    const moved = stepInList(defaultUiLayout(), "botPanelSections", "voiceChat", -1, drawn);
    expect(botPanelSectionOrder(moved.zones.botPanelSections).filter((id) => drawn.includes(id)))
      .toEqual(["routines", "voiceChat", "suggestions", "taskList"]);
    // the edges do nothing
    expect(stepInList(defaultUiLayout(), "botPanelSections", "routines", -1, drawn)).toEqual(defaultUiLayout());
    expect(stepInList(defaultUiLayout(), "botPanelButtons", "close", 1, BOT_PANEL_BUTTON_IDS)).toEqual(defaultUiLayout());
  });

  it("moves a panel tab among the tabs only, whatever else the bot page zone holds", () => {
    const start = defaultUiLayout();
    const moved = stepInList(start, "botPage", "panel:activity", 1, PANEL_TAB_IDS);
    const tabs = moved.zones.botPage.order.filter((id) => (PANEL_TAB_IDS as readonly string[]).includes(id));
    expect(tabs).toEqual(["panel:library", "panel:activity", "panel:coding"]);
    const others = (layout: typeof start) => layout.zones.botPage.order.filter((id) => !id.startsWith("panel:"));
    expect(others(moved)).toEqual(others(start));
  });

  it("steps the message bar as one line with the field in it", () => {
    const start = defaultUiLayout(); // + | field | model, usage, voice
    const modelLeft = stepComposerItem(start, "model", -1);
    expect(modelLeft.zones.composerBar.order).toEqual(["plus", "model", "usage", "voice"]);
    expect(modelLeft.zones.composerBar.left).toBe(2);
    const plusRight = stepComposerItem(start, "plus", 1);
    expect(plusRight.zones.composerBar.order).toEqual(["plus", "model", "usage", "voice"]);
    expect(plusRight.zones.composerBar.left).toBe(0);
    const modelAfterUsage = stepComposerItem(start, "model", 1);
    expect(modelAfterUsage.zones.composerBar.order).toEqual(["plus", "usage", "model", "voice"]);
    expect(modelAfterUsage.zones.composerBar.left).toBe(1);
  });

  it("restores a hidden item, and Reset puts back the defaults of its own lists only", () => {
    let layout = hideInZone(defaultUiLayout(), "botPanelSections", "computer");
    layout = restoreInZone(layout, "botPanelSections", "computer");
    expect(layout.zones.botPanelSections.hidden).toEqual([]);
    expect(layout.zones.botPanelSections.order.at(-1)).toBe("computer");
    layout = hideInZone(layout, "botPanelButtons", "close");
    layout = hideInZone(layout, "botPage", "panel:library");
    layout = hideInZone(layout, "botPage", "card:settings");
    layout = hideInZone(layout, "composerBar", "usage");
    layout = { ...layout, zones: { ...layout.zones, composerBar: { ...layout.zones.composerBar, usagePlacement: "below" } } };
    const panel = resetZone(resetZone(resetList(layout, "botPage", PANEL_TAB_IDS), "botPanelSections"), "botPanelButtons");
    expect(panel.zones.botPanelSections).toEqual(defaultUiLayout().zones.botPanelSections);
    expect(panel.zones.botPanelButtons).toEqual(defaultUiLayout().zones.botPanelButtons);
    expect(panel.zones.botPage.hidden).toEqual(["card:settings"]);
    expect(panel.zones.botPage.order.filter((id) => id.startsWith("panel:"))).toEqual([...PANEL_TAB_IDS]);
    expect(panel.zones.composerBar.hidden).toEqual(["usage"]);
    const bar = resetZone(layout, "composerBar");
    // the reset says the context's place goes on purpose (#10518 C)
    expect(bar.zones.composerBar).toEqual({ ...defaultUiLayout().zones.composerBar, usagePlacement: "below", contextKept: null });
  });
});
