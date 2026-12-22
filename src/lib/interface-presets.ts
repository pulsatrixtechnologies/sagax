// The presets table of the interface presets (M-20261217-036, lot P0): the
// five presets (plan section 4), each a layout, a theme family and the
// appearance settings that preset lists. `applyInterfacePreset(id)` writes
// them through the settings' own functions, never a second settings path, and
// `wornInterfacePreset()` compares the worn values with the five tables,
// storing nothing. A preset never touches what a bot does: no model choice,
// no permission, no proactivity, no notification setting appears here (the
// tests hold that). Each preset writes every setting of its table, putting
// back the default when another preset changed a setting the table does not
// name (the model chip back in the bar, the bot panel's sections at their
// default order). The comparison skips what a layout draws itself (the
// head of Claude Duet and Dots, their own lists, the density of the layouts
// without a bots bar), a null row, and the light or dark variant of the theme
// (the mode stays the person's).
import { useSyncExternalStore } from "react";
import { botReplyBubbles } from "./bot-reply-bubbles";
import { conversationHeaderChoice, setConversationHeader, type ConversationHeader } from "./conversation-header";
import { followUpSuggestions } from "./follow-up-preference";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice, type InterfaceLayoutId } from "./interface-layout";
import { personalizeEntry } from "./personalize-preferences";
import { primaryBotStyle } from "./primary-bot-style";
import { customKindOf } from "./custom-tint";
import { carryMode, defaultVariant, findFamily, isCustomVariant, placeOfSkin, readRememberedVariants, rememberVariant, readSkinAuto, resolveSkin, type SkinFamilyId, type SkinModeChoice } from "./skin-families";
import { chooseSkin, prefersDarkScheme, readSkin, readSkinTint } from "./skins";
import { loadSidebarDensity, setSidebarDensity, useSidebarDensity, type SidebarDensity } from "./sidebar-preferences";
import { chooseThreadsView, threadsMode, useThreadsMode } from "./thread-preferences";
import { getUiLayout, setUiLayout, useUiLayout } from "./ui-layout/preference";
import { hideInZone, moveInZone, restoreInZone } from "./ui-layout/draft";
import { BOT_PANEL_SECTION_IDS, type UiLayoutV1 } from "./ui-layout/types";

export const INTERFACE_PRESET_IDS = ["sagax", "claude", "grok", "duet", "dots"] as const;
export type InterfacePresetId = (typeof INTERFACE_PRESET_IDS)[number];

export interface InterfacePreset {
  id: InterfacePresetId;
  /** The layout of the window (src/lib/interface-layout.ts). */
  layout: InterfaceLayoutId;
  /** The theme family: its basic variant in the light and the dark skin. */
  theme: SkinFamilyId;
  /** The conversation head, or null where the layout draws it (Claude Duet's rounds, Dots' thread head). */
  header: ConversationHeader | null;
  bubbles: "on" | "off";
  followUps: "on" | "off";
  composerSuggestions: "on" | "off";
  lightModelMenu: "on" | "off";
  projects: "on" | "off";
  sidePanelLibrary: "on" | "off";
  /** The model chip: in the bar, under the box (the layout draws it there, the bar keeps its chip), only in the + menu (hidden from the bar), or out of the box (`none`, #8693, #8710: the layout draws no model control there, so the bar's own setting goes back to its default and is not compared). */
  model: "bar" | "under" | "plus" | "none";
  /** Threads, or null where the layout draws its own list (Claude's recents, Dots' rail list). */
  threads: "one" | null;
  /** The bots sidebar's density, or null where the layout draws the left side. */
  density: SidebarDensity | null;
  /** The primary bot in the bots sidebar (Dots: a row, compared only where that sidebar is drawn), or null where the layout draws it. */
  primary: "tile" | "row" | null;
  /** The bot panel's sections: back at the default order ("default"), or Computer then Tasks (Dots). */
  panelOrder: "default" | "computer-first";
}

/** The five tables (plan section 4). */
export const INTERFACE_PRESETS: Readonly<Record<InterfacePresetId, InterfacePreset>> = {
  sagax: {
    id: "sagax", layout: "sagax", theme: "pulsatrix",
    header: "pill", bubbles: "on", followUps: "on",
    composerSuggestions: "off", lightModelMenu: "off", projects: "off", sidePanelLibrary: "off",
    model: "bar", threads: "one", density: "comfortable", primary: "tile", panelOrder: "default",
  },
  claude: {
    id: "claude", layout: "claude", theme: "claude",
    header: "title", bubbles: "off", followUps: "on",
    composerSuggestions: "on", lightModelMenu: "on", projects: "on", sidePanelLibrary: "on",
    model: "under", threads: null, density: null, primary: null, panelOrder: "default",
  },
  grok: {
    id: "grok", layout: "grok", theme: "reference",
    header: "pill", bubbles: "on", followUps: "on",
    composerSuggestions: "off", lightModelMenu: "off", projects: "off", sidePanelLibrary: "off",
    model: "none", threads: "one", density: "comfortable", primary: "tile", panelOrder: "default",
  },
  duet: {
    id: "duet", layout: "duet", theme: "duet",
    header: null, bubbles: "on", followUps: "off",
    composerSuggestions: "off", lightModelMenu: "off", projects: "off", sidePanelLibrary: "off",
    model: "none", threads: "one", density: null, primary: null, panelOrder: "default",
  },
  dots: {
    id: "dots", layout: "dots", theme: "dots",
    header: null, bubbles: "on", followUps: "off",
    composerSuggestions: "off", lightModelMenu: "off", projects: "on", sidePanelLibrary: "off",
    model: "plus", threads: null, density: null, primary: "row", panelOrder: "computer-first",
  },
};

/** The theme family's basic variant worn in the mode worn now; the mode stays the person's. */
function applyTheme(familyId: SkinFamilyId): void {
  const family = findFamily(familyId);
  if (!family) return;
  const worn = placeOfSkin(readSkin(), readSkinTint());
  const remembered = defaultVariant(family, worn.scheme, readRememberedVariants()[familyId] ?? null);
  // #8718: Dots' custom colour is remembered by its kind alone. It is worn
  // again with the colours worn now, else the family's own look returns.
  const wornTint = readSkinTint();
  const custom = family.accentOnly === true && isCustomVariant(remembered);
  const colours = custom && customKindOf(wornTint) === remembered.tint ? wornTint : null;
  const variant = custom && !colours ? family.variants[0]! : remembered;
  const mode: SkinModeChoice = carryMode(variant, readSkinAuto() ? "auto" : worn.scheme, worn.scheme);
  rememberVariant(familyId, variant.id);
  chooseSkin(resolveSkin(variant, mode, prefersDarkScheme()), mode === "auto", colours ?? variant.tint ?? null);
}

/** The bot panel's sections in their default order, the ones the person hid
 * staying hidden (D-20261127-004). */
function panelOrderAtDefault(draft: UiLayoutV1): boolean {
  const zone = draft.zones.botPanelSections;
  const expected = BOT_PANEL_SECTION_IDS.filter((entry) => !zone.hidden.includes(entry)).join("|");
  return zone.order.filter((entry) => (BOT_PANEL_SECTION_IDS as readonly string[]).includes(entry)).join("|") === expected;
}

/** Dots' profile and contact actions precede Computer and Tasks, without the ones the person hid (they stay hidden). */
const computerFirst = (draft: UiLayoutV1): string[] => ["dotsProfile", "dotsContact", "computer", "taskList"].filter((entry) => !draft.zones.botPanelSections.hidden.includes(entry));

function restorePanelOrder(draft: UiLayoutV1): UiLayoutV1 {
  if (panelOrderAtDefault(draft)) return draft;
  const zone = draft.zones.botPanelSections;
  let out = draft;
  let target = 0;
  for (const entry of BOT_PANEL_SECTION_IDS) {
    if (zone.hidden.includes(entry)) continue;
    out = moveInZone(out, "botPanelSections", entry, target);
    target += 1;
  }
  return out;
}

/** Write the preset: the layout, the theme, then each listed setting by its own function. */
export function applyInterfacePreset(id: InterfacePresetId): void {
  applySettings(INTERFACE_PRESETS[id]);
}

export function presetForFamily(family: SkinFamilyId): InterfacePreset {
  const id = INTERFACE_PRESET_IDS.find((key) => INTERFACE_PRESETS[key].theme === family);
  return INTERFACE_PRESETS[id ?? "sagax"];
}

// Display only. Keep a mixed pair untouched until the person chooses a tile.
export function selectedAppearance(layout: InterfaceLayoutId, family: SkinFamilyId): SkinFamilyId | null {
  return presetForFamily(family).layout === layout ? family : null;
}

export function applyAppearance(theme: SkinFamilyId): void {
  applySettings({ ...presetForFamily(theme), theme });
}

function applySettings(preset: InterfacePreset): void {
  interfaceLayoutChoice.set(preset.layout);
  applyTheme(preset.theme);
  if (preset.header) setConversationHeader(preset.header);
  botReplyBubbles.set(preset.bubbles);
  followUpSuggestions.set(preset.followUps);
  personalizeEntry("composerSuggestions").choice.set(preset.composerSuggestions);
  personalizeEntry("lightModelMenu").choice.set(preset.lightModelMenu);
  personalizeEntry("projects").choice.set(preset.projects);
  personalizeEntry("sidePanelLibrary").choice.set(preset.sidePanelLibrary);
  let draft = getUiLayout();
  const start = draft;
  // The model chip is only drawn under the box where the bar does not hide it
  // (lot D3b, D-20261217-024), so "under" restores it as "bar" does; so does
  // "none", whose layout draws no model control in the box at all.
  if (preset.model === "plus") draft = hideInZone(draft, "composerBar", "model");
  else draft = restoreInZone(draft, "composerBar", "model");
  if (preset.panelOrder !== "computer-first") draft = restorePanelOrder(draft);
  else for (const [index, entry] of computerFirst(draft).entries()) draft = moveInZone(draft, "botPanelSections", entry, index);
  if (draft !== start) setUiLayout(draft);
  if (preset.threads) chooseThreadsView(preset.threads === "one" ? "hidden" : "sidebar");
  if (preset.density) setSidebarDensity(preset.density);
  if (preset.primary) primaryBotStyle.set(preset.primary);
}

/** The key a bot's device request applies a preset under (M-20261217-036,
 * lot P2): a step, not a stored preference; nothing keeps the id. */
export const INTERFACE_PRESET_APPLY_KEY = "sagax.interfacePreset.v1";

/** The preset a request names, or null when the id is not one of the five. */
export function interfacePresetIdOf(value: unknown): InterfacePresetId | null {
  return INTERFACE_PRESET_IDS.includes(value as InterfacePresetId) ? (value as InterfacePresetId) : null;
}

/** A device request that named the interface preset setting (appearance.interfacePreset): applies the preset the id names; an unknown id changes nothing. True when the key was that setting's. */
export function applyInterfacePresetRequest(key: string, value: unknown): boolean {
  if (key !== INTERFACE_PRESET_APPLY_KEY) return false;
  const id = interfacePresetIdOf(value);
  if (id) applyInterfacePreset(id);
  return true;
}

export type WornInterfacePreset = InterfacePresetId | "customized";

function worns(preset: InterfacePreset): boolean {
  if (interfaceLayoutChoice.get() !== preset.layout) return false;
  if (placeOfSkin(readSkin(), readSkinTint()).family.id !== preset.theme) return false;
  if (preset.header && conversationHeaderChoice.get() !== preset.header) return false;
  if (botReplyBubbles.get() !== preset.bubbles) return false;
  if (followUpSuggestions.get() !== preset.followUps) return false;
  for (const entryId of ["composerSuggestions", "lightModelMenu", "projects", "sidePanelLibrary"] as const) {
    const entry = personalizeEntry(entryId);
    if (entry.wired && entry.choice.get() !== preset[entryId]) return false;
  }
  const layout = getUiLayout();
  const modelHidden = layout.zones.composerBar.hidden.includes("model");
  if (preset.model !== "none" && (preset.model === "plus" ? !modelHidden : modelHidden)) return false;
  if (preset.threads && threadsMode() !== "one") return false;
  if (preset.density && loadSidebarDensity() !== preset.density) return false;
  if (preset.primary && INTERFACE_LAYOUTS[preset.layout].left === "bots" && primaryBotStyle.get() !== preset.primary) return false;
  if (preset.panelOrder === "computer-first") {
    const order = layout.zones.botPanelSections.order;
    if (computerFirst(layout).some((entry, index) => order[index] !== entry)) return false;
  } else if (!panelOrderAtDefault(layout)) return false;
  return true;
}

/** Which preset the worn settings match, "customized" when one moved (nothing is stored). */
export function wornInterfacePreset(): WornInterfacePreset {
  for (const id of INTERFACE_PRESET_IDS) if (worns(INTERFACE_PRESETS[id])) return id;
  return "customized";
}

// Studio and Atelier use the Sagax settings with their own colours.
export function hasCustomAppearance(): boolean {
  const theme = placeOfSkin(readSkin(), readSkinTint()).family.id;
  return !worns({ ...presetForFamily(theme), theme });
}

/** The picker stamps data-skin. That is the notice a theme change gives this window. */
function subscribeWornSkin(listener: () => void): () => void {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return () => undefined;
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin", "data-skin-tint"] });
  return () => observer.disconnect();
}

function wornSkinStamp(): string {
  return `${readSkin()}\0${readSkinTint() ?? ""}`;
}

/** The same answer as wornInterfacePreset, re-read when a setting the comparison reads changes. */
export function useWornInterfacePreset(): WornInterfacePreset {
  interfaceLayoutChoice.use();
  conversationHeaderChoice.use();
  botReplyBubbles.use();
  followUpSuggestions.use();
  personalizeEntry("composerSuggestions").choice.use();
  personalizeEntry("lightModelMenu").choice.use();
  personalizeEntry("projects").choice.use();
  personalizeEntry("sidePanelLibrary").choice.use();
  useUiLayout();
  useThreadsMode();
  useSidebarDensity();
  primaryBotStyle.use();
  useSyncExternalStore(subscribeWornSkin, wornSkinStamp, () => "");
  return wornInterfacePreset();
}