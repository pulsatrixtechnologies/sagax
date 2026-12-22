// @vitest-environment happy-dom
// M-20261217-036, lot P2: the bot's device request applies the preset in the
// person's own appearance, for real: applyInterfacePresetRequest takes the
// step, applyBotPreference (the bot-act channel) routes through it and never
// stores a key for it.
import { describe, expect, it } from "vitest";

import { interfaceLayoutChoice } from "./interface-layout";
import { applyInterfacePresetRequest, INTERFACE_PRESET_APPLY_KEY } from "./interface-presets";
import { applyBotPreference } from "./user-preferences-sync";

describe("an interface preset applied from a bot's request (lot P2)", () => {
  it("applies the preset the id names, in the person's own settings", () => {
    expect(applyInterfacePresetRequest(INTERFACE_PRESET_APPLY_KEY, "claude")).toBe(true);
    expect(interfaceLayoutChoice.get()).toBe("claude");
  });

  it("takes the step for the key and stores nothing, even for an unknown id", () => {
    interfaceLayoutChoice.set("sagax");
    expect(applyInterfacePresetRequest("sagax.interfacePreset.v1", "nope")).toBe(true);
    expect(interfaceLayoutChoice.get()).toBe("sagax");
    expect(applyInterfacePresetRequest("omb-skin", "day")).toBe(false);
  });

  it("applyBotPreference routes the key to the preset and keeps no phantom key", () => {
    interfaceLayoutChoice.set("sagax");
    applyBotPreference(INTERFACE_PRESET_APPLY_KEY, "claude");
    expect(interfaceLayoutChoice.get()).toBe("claude");
    expect(window.localStorage.getItem(INTERFACE_PRESET_APPLY_KEY)).toBeNull();
  });
});