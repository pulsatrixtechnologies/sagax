// @vitest-environment happy-dom
// The presets table of the interface presets (M-20261217-036, lot P0): each
// preset applies exactly its table through the existing setters, the worn
// preset is recognized, one changed setting makes it customized, sagax
// restores the defaults, and no preset carries a setting about what a bot
// does (models, permissions, proactivity, notifications).
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { botReplyBubbles } from "./bot-reply-bubbles";
import { conversationHeaderChoice, setConversationHeader } from "./conversation-header";
import { followUpSuggestions } from "./follow-up-preference";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice } from "./interface-layout";
import { applyInterfacePreset, INTERFACE_PRESETS, INTERFACE_PRESET_IDS, wornInterfacePreset } from "./interface-presets";
import { personalizeEntry } from "./personalize-preferences";
import { primaryBotStyle } from "./primary-bot-style";
import { chooseSkin, readSkin, readSkinTint } from "./skins";
import { placeOfSkin, rememberVariant } from "./skin-families";
import { loadSidebarDensity, setSidebarDensity } from "./sidebar-preferences";
import { chooseThreadsView, setShowThreads, threadsMode } from "./thread-preferences";
import { botPanelSectionOrder } from "./ui-layout/bot-panel-order";
import { getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "./ui-layout/preference";
import { BOT_PANEL_SECTION_IDS } from "./ui-layout/types";
import { hideInZone, moveInZone, restoreInZone } from "./ui-layout/draft";

const PERSONALIZE_IDS = ["composerSuggestions", "lightModelMenu", "projects", "sidePanelLibrary"] as const;
const TABLE_KEYS = [
  "bubbles", "composerSuggestions", "density", "followUps", "header", "id", "layout", "lightModelMenu",
  "model", "panelOrder", "primary", "projects", "sidePanelLibrary", "theme", "threads",
].sort();

function wornSettings() {
  return {
    layout: interfaceLayoutChoice.get(),
    theme: placeOfSkin(readSkin(), readSkinTint()).family.id,
    header: conversationHeaderChoice.get(),
    bubbles: botReplyBubbles.get(),
    followUps: followUpSuggestions.get(),
    personalize: Object.fromEntries(PERSONALIZE_IDS.map((id) => [id, personalizeEntry(id).choice.get()])),
    modelHidden: getUiLayout().zones.composerBar.hidden.includes("model"),
    threads: threadsMode(),
    density: loadSidebarDensity(),
    primary: primaryBotStyle.get(),
    panelOrder: botPanelSectionOrder(getUiLayout().zones.botPanelSections),
  };
}

beforeEach(() => {
  localStorage.clear();
  resetUiLayoutStoreForTests();
  chooseSkin("pulsatrix", false, null);
  setShowThreads(false);
  chooseThreadsView("hidden");
  setSidebarDensity("comfortable");
});

afterEach(() => {
  resetUiLayoutStoreForTests();
});

describe("the presets table", () => {
  it("carries only appearance settings: nothing about what a bot does", () => {
    for (const id of INTERFACE_PRESET_IDS) {
      const keys = Object.keys(INTERFACE_PRESETS[id]).sort();
      expect(keys, id).toEqual(TABLE_KEYS);
      expect(keys.filter((key) => /permission|proactive|notif/i.test(key)), id).toEqual([]);
    }
  });

  it("lists each layout with its theme family, one preset per layout", () => {
    for (const id of INTERFACE_PRESET_IDS) {
      expect(INTERFACE_PRESETS[id].layout).toBe(id);
      expect(INTERFACE_LAYOUTS[id].id).toBe(id);
    }
  });
});

describe("applyInterfacePreset", () => {
  it("applies exactly its table, through the existing settings", () => {
    for (const id of INTERFACE_PRESET_IDS) {
      const preset = INTERFACE_PRESETS[id];
      applyInterfacePreset(id);
      const worn = wornSettings();
      expect(worn.layout, id).toBe(preset.layout);
      expect(worn.theme, id).toBe(preset.theme);
      if (preset.header) expect(worn.header, id).toBe(preset.header);
      expect(worn.bubbles, id).toBe(preset.bubbles);
      expect(worn.followUps, id).toBe(preset.followUps);
      for (const entry of PERSONALIZE_IDS) expect(worn.personalize[entry], `${id}:${entry}`).toBe(preset[entry]);
      expect(worn.modelHidden, id).toBe(preset.model === "plus");
      if (preset.threads) expect(worn.threads, id).toBe("one");
      if (preset.density) expect(worn.density, id).toBe(preset.density);
      if (preset.primary) expect(worn.primary, id).toBe(preset.primary);
      if (preset.panelOrder === "computer-first") {
        expect(getUiLayout().zones.botPanelSections.order.slice(0, 4), id).toEqual(["dotsProfile", "dotsContact", "computer", "taskList"]);
      }
    }
  });

  it("sagax puts the app back at its defaults", () => {
    applyInterfacePreset("dots");
    setConversationHeader("title");
    botReplyBubbles.set("off");
    followUpSuggestions.set("off");
    personalizeEntry("composerSuggestions").choice.set("on");
    setSidebarDensity("compact");
    primaryBotStyle.set("row");
    setShowThreads(true);
    expect(wornInterfacePreset()).not.toBe("sagax");
    applyInterfacePreset("sagax");
    expect(wornSettings()).toEqual({
      layout: "sagax",
      theme: "pulsatrix",
      header: "pill",
      bubbles: "on",
      followUps: "on",
      personalize: { composerSuggestions: "off", lightModelMenu: "off", projects: "off", sidePanelLibrary: "off" },
      modelHidden: false,
      threads: "one",
      density: "comfortable",
      primary: "tile",
      panelOrder: [...BOT_PANEL_SECTION_IDS],
    });
    expect(wornInterfacePreset()).toBe("sagax");
  });
});

describe("wornInterfacePreset", () => {
  it("recognizes each preset right after it is applied", () => {
    for (const id of INTERFACE_PRESET_IDS) {
      applyInterfacePreset(id);
      expect(wornInterfacePreset()).toBe(id);
    }
  });

  it("says customized when one setting moved", () => {
    for (const id of INTERFACE_PRESET_IDS) {
      const preset = INTERFACE_PRESETS[id];
      applyInterfacePreset(id);
      botReplyBubbles.set(preset.bubbles === "on" ? "off" : "on");
      expect(wornInterfacePreset(), `${id}:bubbles`).toBe("customized");
      botReplyBubbles.set(preset.bubbles);
      followUpSuggestions.set(preset.followUps === "on" ? "off" : "on");
      expect(wornInterfacePreset(), `${id}:followUps`).toBe("customized");
      followUpSuggestions.set(preset.followUps);
      // one knob the preset lists, moved and put back
      if (preset.density) {
        setSidebarDensity("compact");
        expect(wornInterfacePreset(), `${id}:density`).toBe("customized");
        setSidebarDensity(preset.density);
        expect(wornInterfacePreset(), `${id}:density restored`).toBe(id);
      }
      // #8693, #8710: a "none" preset's layout draws no model control in the box, so the bar's setting is not compared (next test)
      if (preset.model !== "plus" && preset.model !== "none") {
        setUiLayout(hideInZone(getUiLayout(), "composerBar", "model"));
        expect(wornInterfacePreset(), `${id}:model`).toBe("customized");
        setUiLayout(restoreInZone(getUiLayout(), "composerBar", "model"));
        expect(wornInterfacePreset(), `${id}:model restored`).toBe(id);
      }
      expect(wornInterfacePreset(), `${id}:restored`).toBe(id);
    }
  });

  it("the grok and duet presets keep the model out of the box: the bar's chip goes back to its default and is not compared (#8693, #8710)", () => {
    expect(Object.fromEntries(INTERFACE_PRESET_IDS.map((id) => [id, INTERFACE_PRESETS[id].model]))).toEqual({
      sagax: "bar", claude: "under", grok: "none", duet: "none", dots: "plus",
    });
    for (const id of ["grok", "duet"] as const) {
      // a Duet preset applied before this change left the chip hidden: still that preset
      applyInterfacePreset(id);
      setUiLayout(hideInZone(getUiLayout(), "composerBar", "model"));
      expect(wornInterfacePreset(), `${id}:hidden`).toBe(id);
      applyInterfacePreset(id);
      expect(getUiLayout().zones.composerBar.hidden, id).not.toContain("model");
      expect(wornInterfacePreset(), id).toBe(id);
    }
  });

  it("says customized when the model chip or a zone moved", () => {
    applyInterfacePreset("sagax");
    setUiLayout(hideInZone(getUiLayout(), "composerBar", "model"));
    expect(wornInterfacePreset()).toBe("customized");
    applyInterfacePreset("dots");
    expect(getUiLayout().zones.composerBar.hidden).toContain("model");
    expect(wornInterfacePreset()).toBe("dots");
  });

  it("says customized when the bot panel order moved under a default preset", () => {
    applyInterfacePreset("sagax");
    setUiLayout(moveInZone(getUiLayout(), "botPanelSections", "computer", 0));
    expect(wornInterfacePreset()).toBe("customized");
    applyInterfacePreset("claude");
    expect(wornInterfacePreset()).toBe("claude");
    applyInterfacePreset("dots");
    expect(wornInterfacePreset()).toBe("dots");
  });

  it.each([["computer", "taskList"], ["taskList", "computer"]])("wears Dots with %s hidden: %s leads, the primary bot written as a row", (hid, lead) => {
    setUiLayout(hideInZone(getUiLayout(), "botPanelSections", hid));
    applyInterfacePreset("dots");
    expect([getUiLayout().zones.botPanelSections.hidden, botPanelSectionOrder(getUiLayout().zones.botPanelSections)[0], primaryBotStyle.get(), wornInterfacePreset()]).toEqual([[hid], lead, "row", "dots"]);
  });

  it("keeps the colour the person chose for Dots, and stays the Dots preset (#8718)", () => {
    applyInterfacePreset("dots");
    chooseSkin(readSkin(), false, "green");
    rememberVariant("dots", "green");
    expect(wornInterfacePreset(), "a colour is the person's, not a customization").toBe("dots");
    applyInterfacePreset("sagax");
    expect(readSkinTint()).toBeNull();
    applyInterfacePreset("dots");
    expect([placeOfSkin(readSkin(), readSkinTint()).family.id, readSkinTint()]).toEqual(["dots", "green"]);
    // a custom value worn now is kept with its colours; remembered by its kind alone, the family's own look returns
    chooseSkin(readSkin(), false, "custom:#7c5cff");
    rememberVariant("dots", "custom");
    applyInterfacePreset("dots");
    expect(readSkinTint()).toBe("custom:#7c5cff");
    applyInterfacePreset("sagax");
    applyInterfacePreset("dots");
    expect([readSkinTint(), document.documentElement.dataset.skinTint, wornInterfacePreset()]).toEqual([null, undefined, "dots"]);
  });

  it("wears B when every preset follows every other (A then B)", () => {
    for (const b of INTERFACE_PRESET_IDS) {
      for (const a of INTERFACE_PRESET_IDS) {
        applyInterfacePreset(a);
        applyInterfacePreset(b);
        const label = `${a}->${b}`;
        expect(wornInterfacePreset(), label).toBe(b);
        const modelHidden = getUiLayout().zones.composerBar.hidden.includes("model");
        expect(modelHidden, `${label}:model`).toBe(INTERFACE_PRESETS[b].model === "plus");
        const panel = getUiLayout().zones.botPanelSections;
        const shown = botPanelSectionOrder(panel);
        if (INTERFACE_PRESETS[b].panelOrder === "computer-first") {
          expect(shown.slice(0, 2), `${label}:panel`).toEqual(["computer", "taskList"]);
        } else {
          expect(shown, `${label}:panel`).toEqual(BOT_PANEL_SECTION_IDS.filter((id) => !panel.hidden.includes(id)));
        }
      }
    }
  });

  it("says customized when the threads moved, and skips what a layout draws itself", () => {
    applyInterfacePreset("sagax");
    setShowThreads(true);
    expect(wornInterfacePreset()).toBe("customized");
    applyInterfacePreset("claude");
    setShowThreads(true);
    expect(wornInterfacePreset()).toBe("claude");
  });
});