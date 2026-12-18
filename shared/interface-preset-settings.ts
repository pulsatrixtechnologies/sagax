// Interface presets, lot P2 (M-20261217-036): the registry's rows for the
// two settings a bot uses to apply an interface preset, or its layout alone,
// in the person's own appearance. The person's own settings, no admin
// anywhere. The registry passes its `add`; the rows live here, apart from the
// table, so the table's size pin does not grow.
import type { SettingSpec } from "./settings-spec.ts";

export function addInterfacePresetSettings(add: (spec: SettingSpec) => void): void {
  // The layout alone: the synced preference the layout module reads.
  add({
    key: "appearance.interfaceLayout", family: "appearance", target: "none",
    value: "enum:sagax|claude|grok|duet|dots",
    label: "Interface layout (the window's arrangement alone: sagax, claude, grok, duet, dots; the theme stays the worn one)",
    where: "Settings > General > Appearance > More appearance > Presets",
    read: () => ({ path: "/api/me/preferences", preference: "sagax.interfaceLayout.v1" }),
    write: (_ids, v) => ({ ui: "setPreference", input: { key: "sagax.interfaceLayout.v1", value: typeof v === "string" ? v : JSON.stringify(v) } }),
  });
  // The whole preset: a step, not a stored preference (nothing keeps the id).
  // The open app applies it through applyInterfacePreset and answers the
  // preset the worn settings match; the app refuses an unknown id with a
  // clear message (src/lib/device-settings.ts).
  add({
    key: "appearance.interfacePreset", family: "appearance", target: "none",
    value: "enum:sagax|claude|grok|duet|dots",
    label: "Apply an interface preset by its id (sagax: today's window, claude, grok, duet, dots): its layout, theme and the appearance settings it lists; get answers the preset the worn settings match, customized when one moved",
    where: "Settings > General > Appearance > More appearance > Presets",
    read: () => ({ path: "/api/me/device-settings/apply", device: "sagax.interfacePreset.v1" }),
    write: (_ids, v) => ({ ui: "setPreference", input: { key: "sagax.interfacePreset.v1", value: typeof v === "string" ? v : JSON.stringify(v) } }),
  });
}