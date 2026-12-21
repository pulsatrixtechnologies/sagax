import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { DEVICE_PREFERENCE_KEYS, SETTINGS } from "../../shared/settings-actions";
import { USER_PREFERENCE_KEYS } from "../../shared/user-preferences";
import { BotNameTitleStack } from "../components/bot-settings/BotNameTitleStack";
import { en, ensureLocale } from "../locales";
import {
  BOT_PANEL_HEAD_ALIGN_KEY,
  BOT_PANEL_HEAD_ALIGNS,
  botPanelHeadAlignChoice,
  parseBotPanelHeadAlign,
  setBotPanelHeadAlign,
} from "./bot-panel-head-align";

// The owner, 2026-12-03 [M-20261203-009, D-20261203-018]: the bot panel's head
// is centred as it was, the whole of it; the left-aligned head of #5985 stays
// as a personal choice in Settings > Appearance. #9411 (merged in #9424) moved
// the row from the Sidebar group to the Layout group, beside the bot panel's
// other row, BotPanelLayoutFold.
describe("bot panel header alignment: centred or left (D-20261203-018)", () => {
  afterEach(() => {
    setBotPanelHeadAlign("center");
    try {
      globalThis.localStorage?.removeItem(BOT_PANEL_HEAD_ALIGN_KEY);
    } catch {
      // jsdom without storage
    }
  });

  it("is Centered for a person who never touched the setting", () => {
    let stored: string | null = null;
    try { stored = globalThis.localStorage?.getItem(BOT_PANEL_HEAD_ALIGN_KEY) ?? null; } catch { /* no storage */ }
    expect(stored).toBeNull();
    expect(botPanelHeadAlignChoice.get()).toBe("center");
    expect(parseBotPanelHeadAlign(null)).toBe("center");
    expect(parseBotPanelHeadAlign(undefined)).toBe("center");
    expect(parseBotPanelHeadAlign("")).toBe("center");
    expect(parseBotPanelHeadAlign("nope")).toBe("center");
  });

  it("has two values, Centered first, and keeps the one the person picks", () => {
    expect(BOT_PANEL_HEAD_ALIGNS).toEqual(["center", "left"]);
    expect(parseBotPanelHeadAlign("left")).toBe("left");
    setBotPanelHeadAlign("left");
    expect(botPanelHeadAlignChoice.get()).toBe("left");
    setBotPanelHeadAlign("center");
    expect(botPanelHeadAlignChoice.get()).toBe("center");
    // a value this build does not know changes nothing
    setBotPanelHeadAlign("right" as never);
    expect(botPanelHeadAlignChoice.get()).toBe("center");
  });

  it("follows the person like its neighbours: a synced appearance key, and a setting a bot can read and change", () => {
    expect(USER_PREFERENCE_KEYS).toContain(BOT_PANEL_HEAD_ALIGN_KEY);
    expect(DEVICE_PREFERENCE_KEYS.has(BOT_PANEL_HEAD_ALIGN_KEY)).toBe(true);
    const spec = SETTINGS.find((setting) => setting.key === "appearance.botPanelHeadAlign");
    expect(spec?.value).toBe("enum:center|left");
    expect(spec?.where).toContain("Sidebar");
    expect(spec?.write({}, "left")).toEqual({ ui: "setPreference", input: { key: BOT_PANEL_HEAD_ALIGN_KEY, value: "left" } });
  });

  it("the name and title stack is centred unless told Left", () => {
    const stack = (align?: "center" | "left") => renderToStaticMarkup(createElement(BotNameTitleStack, { name: "Pepper", title: "Research", ...(align ? { align } : {}) }));
    for (const html of [stack(), stack("center")]) {
      expect(html).toContain('data-bot-name-align="center"');
      expect(html).toMatch(/data-bot-name-title=""[^>]*class="[^"]*items-center text-center/);
      expect(html).toMatch(/data-bot-title-line="" class="[^"]*justify-center/);
      expect(html).not.toContain("items-start");
      expect(html).not.toContain("justify-start");
    }
    const left = stack("left");
    expect(left).toContain('data-bot-name-align="left"');
    expect(left).toMatch(/data-bot-name-title=""[^>]*class="[^"]*items-start text-left/);
    expect(left).toMatch(/data-bot-title-line="" class="[^"]*justify-start/);
    expect(left).not.toContain("items-center text-center");
  });

  it("has its row in Settings > Appearance > Layout, with the bot panel's other row, Centered listed first", () => {
    const page = readFileSync(new URL("../components/settings/AppearanceSettings.tsx", import.meta.url), "utf8");
    expect(page).toContain('rowId="botPanelHeadAlign"');
    const layout = page.match(/groupId="layout">([\s\S]*?)<\/SettingsGroup>/)?.[1];
    expect(layout).toContain("<BotPanelHeadAlignRow />");
    expect(layout).toContain("<BotPanelLayoutFold />");
    expect(page).toMatch(/BOT_PANEL_HEAD_ALIGNS\.map/);
  });

  it("the native app keeps parity on the iPad's docked panel: the desktop's key, the same default, both layouts and the same row (D-20261129-061)", () => {
    const swift = (path: string) => readFileSync(new URL(`../../ios/${path}`, import.meta.url), "utf8");
    const core = swift("Sources/CompanionCore/PersonPreferences.swift");
    expect(core).toContain(`public static let key = "${BOT_PANEL_HEAD_ALIGN_KEY}"`);
    for (const value of BOT_PANEL_HEAD_ALIGNS) expect(core).toMatch(new RegExp(`\\n    case ${value}\\n`));
    // absent, or a value it does not know: centred
    expect(core).toMatch(/raw == BotPanelHeadAlign\.left\.rawValue \? \.left : \.center/);
    expect(core).toMatch(/static let all = \[[^\]]*botPanelHeadAlign\]/);
    const panel = swift("App/Desktop/BotPanel.swift");
    expect(panel).toMatch(/BotPanelIdentity\(bot: current, align: prefs\.botPanelHeadAlign,/);
    expect(panel).toMatch(/VStack\(alignment: align\.horizontal, spacing: 0\)/);
    // the identity block and the tabs row, each on the chosen side
    expect(panel.match(/\.frame\(maxWidth: \.infinity, alignment: align\.frame\)/g)).toHaveLength(2);
    const settings = swift("App/Desktop/DesktopSettingsSections2.swift");
    expect(settings).toContain('DesktopCompactRow(Text("Bot panel header"), identifier: "botPanelHeadAlign")');
    expect(settings).toMatch(/BotPanelHeadAlign\.allCases\.map/);
    expect(settings).toMatch(/prefs\.setBotPanelHeadAlign\(session, \$0\)/);
  });

  it("is worded in English and in Québec French, with no dash", async () => {
    const keys = ["settings.botPanelHeadAlign.title", "settings.botPanelHeadAlign.chooseAria", "settings.botPanelHeadAlign.center", "settings.botPanelHeadAlign.left"] as const;
    const fr = await ensureLocale("fr") as Record<string, string>;
    expect(en["settings.botPanelHeadAlign.center"]).toBe("Centered");
    expect(en["settings.botPanelHeadAlign.left"]).toBe("Left");
    expect(fr["settings.botPanelHeadAlign.center"]).toBe("Centré");
    expect(fr["settings.botPanelHeadAlign.left"]).toBe("À gauche");
    for (const key of keys) {
      for (const text of [en[key], fr[key]]) {
        expect(text, key).toBeTruthy();
        expect(text, key).not.toMatch(/[–—]/);
      }
    }
  });
});
