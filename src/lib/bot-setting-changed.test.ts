import { describe, expect, it } from "vitest";
import { botSettingDiffers, resolvedBotSetting } from "./bot-setting-changed";

describe("botSettingDiffers", () => {
  it("treats an absent off switch as the product default", () => {
    expect(resolvedBotSetting("autoStartVps", undefined)).toBe(false);
    expect(resolvedBotSetting("keepDesktopRunning", false)).toBe(false);
    expect(botSettingDiffers("autoStartVps", undefined, undefined)).toBe(false);
    expect(botSettingDiffers("autoStartVps", false, undefined)).toBe(false);
    expect(botSettingDiffers("autoStartVps", true, undefined)).toBe(true);
    expect(botSettingDiffers("keepDesktopRunning", true, false)).toBe(true);
  });

  it("uses the template when the template sets the field", () => {
    expect(botSettingDiffers("cloudBackend", "vps", "vps")).toBe(false);
    expect(botSettingDiffers("cloudBackend", "box", undefined)).toBe(false);
    expect(botSettingDiffers("cloudBackend", "vps", undefined)).toBe(true);
    expect(botSettingDiffers("cloudBackend", undefined, "vps")).toBe(true);
  });

  it("leaves a row that is not a bot field unchanged", () => {
    expect(botSettingDiffers("theme", undefined, undefined)).toBe(false);
    expect(botSettingDiffers("browser", false, undefined)).toBe(true);
    expect(botSettingDiffers("browser", undefined, undefined)).toBe(false);
  });
});
