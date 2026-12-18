// M-20261217-036, lot P2: a bot applies an interface preset, or takes its
// layout alone, in the person's own appearance settings (sagax_settings);
// the person's own settings, no admin anywhere.
import { describe, expect, it } from "vitest";

import { DEVICE_PREFERENCE_KEYS, settingSpec } from "./settings-actions.ts";
import { USER_PREFERENCE_KEYS } from "./user-preferences.ts";

const PRESETS = ["sagax", "claude", "grok", "duet", "dots"];

describe("the interface presets settings (lot P2)", () => {
  it("appearance.interfaceLayout takes the layout alone, in the synced preference", () => {
    const spec = settingSpec("appearance.interfaceLayout");
    expect(spec).toBeDefined();
    expect(spec!.value).toBe("enum:sagax|claude|grok|duet|dots");
    expect(spec!.where).toBe("Settings > General > Appearance > More appearance > Presets");
    expect(USER_PREFERENCE_KEYS).toContain("sagax.interfaceLayout.v1");
    expect(spec!.read!({})).toMatchObject({ path: "/api/me/preferences", preference: "sagax.interfaceLayout.v1" });
    expect(spec!.write!({ target: "t1", botId: "b1" }, "claude")).toEqual({ ui: "setPreference", input: { key: "sagax.interfaceLayout.v1", value: "claude" } });
  });

  it("appearance.interfacePreset applies a preset by its id through the person's open app", () => {
    const spec = settingSpec("appearance.interfacePreset");
    expect(spec).toBeDefined();
    expect(spec!.value).toBe("enum:sagax|claude|grok|duet|dots");
    expect(spec!.where).toBe("Settings > General > Appearance > More appearance > Presets");
    // the id is checked where the app answers, with a clear message (the app refuses an unknown id)
    for (const id of PRESETS) {
      expect(spec!.write!({ target: "t1", botId: "b1" }, id)).toEqual({ ui: "setPreference", input: { key: "sagax.interfacePreset.v1", value: id } });
    }
    expect(spec!.read!({})).toMatchObject({ path: "/api/me/device-settings/apply", device: "sagax.interfacePreset.v1" });
    // the channel carries the key, so the device request reaches the open app
    expect(DEVICE_PREFERENCE_KEYS.has("sagax.interfacePreset.v1")).toBe(true);
  });
});