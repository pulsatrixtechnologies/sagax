// Swatches the shared colour picker offers: the skins' decorative colours
// (--skin-swatch of each variant) and every mascot palette.
import type { LocaleKey } from "@/locales";
import { MASCOT_COLOR_GROUPS, MASCOT_COLOR_HEX, paletteSwatches, type MascotColorGroup, type MascotColorName } from "../../shared/mascot-colors";

export interface ColourPreset {
  id: string;
  hex: string;
  label: LocaleKey;
}

/** One swatch per skin colour, duo-tone and mood, in the dark ground's swatch colour. */
export const SKIN_COLOUR_PRESETS: readonly ColourPreset[] = [
  { id: "pulsatrix", hex: "#3c76f4", label: "colourPicker.preset.pulsatrix" },
  { id: "atelier", hex: "#a05f25", label: "colourPicker.preset.atelier" },
  { id: "red", hex: "#ef4444", label: "settings.skin.variant.red" },
  { id: "pink", hex: "#ec4899", label: "settings.skin.variant.pink" },
  { id: "blue", hex: "#3b82f6", label: "settings.skin.variant.blue" },
  { id: "green", hex: "#22c55e", label: "settings.skin.variant.green" },
  { id: "yellow", hex: "#eab308", label: "settings.skin.variant.yellow" },
  { id: "aurore", hex: "#f87171", label: "settings.skin.variant.aurore" },
  { id: "ocean", hex: "#38bdf8", label: "settings.skin.variant.ocean" },
  { id: "neon", hex: "#818cf8", label: "settings.skin.variant.neon" },
  { id: "foret", hex: "#84cc16", label: "settings.skin.variant.foret" },
  { id: "cyberpunk", hex: "#c86bf0", label: "settings.skin.variant.cyberpunk" },
  { id: "sunset", hex: "#fb7185", label: "settings.skin.variant.sunset" },
  { id: "nordic", hex: "#7dd3fc", label: "settings.skin.variant.nordic" },
  { id: "candy", hex: "#f9a8d4", label: "settings.skin.variant.candy" },
];

export const MASCOT_GROUP_LABEL = {
  vivid: "mascot.color.group.vivid",
  pastel: "mascot.color.group.pastel",
  deep: "mascot.color.group.deep",
  neon: "mascot.color.group.neon",
  neutral: "mascot.color.group.neutral",
  clay: "mascot.color.group.clay",
} as const satisfies Record<MascotColorGroup, LocaleKey>;

/** Names that already have a catalog label. The other palette names stay as their id. */
const NAMED: Partial<Record<MascotColorName, LocaleKey>> = {
  white: "mascotPicker.color.white",
  brown: "mascotPicker.color.brown",
  red: "mascotPicker.color.red",
  orange: "mascotPicker.color.orange",
  amber: "mascotPicker.color.amber",
  yellow: "mascotPicker.color.yellow",
  green: "mascotPicker.color.green",
  teal: "mascotPicker.color.teal",
  blue: "mascotPicker.color.blue",
  violet: "mascotPicker.color.violet",
  pink: "mascotPicker.color.pink",
  grey: "mascotPicker.color.grey",
};

export function mascotPresetLabel(name: MascotColorName): LocaleKey | null {
  return NAMED[name] ?? null;
}

export interface MascotPresetGroup {
  group: MascotColorGroup;
  label: LocaleKey;
  swatches: { id: string; name: MascotColorName; hex: string; label: LocaleKey | null }[];
}

export function mascotPresetGroups(): MascotPresetGroup[] {
  return MASCOT_COLOR_GROUPS.map((group) => ({
    group,
    label: MASCOT_GROUP_LABEL[group],
    swatches: paletteSwatches(group).map((name) => ({
      id: `${group}-${name}`,
      name,
      hex: MASCOT_COLOR_HEX[name].toLowerCase(),
      label: mascotPresetLabel(name),
    })),
  }));
}
