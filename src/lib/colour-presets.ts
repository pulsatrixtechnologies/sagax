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

/** Every palette name, in English and French. A swatch never speaks its raw id. */
const MASCOT_COLOUR_LABEL = {
  red: "mascotPicker.color.red",
  coral: "mascotPicker.color.coral",
  orange: "mascotPicker.color.orange",
  amber: "mascotPicker.color.amber",
  yellow: "mascotPicker.color.yellow",
  green: "mascotPicker.color.green",
  teal: "mascotPicker.color.teal",
  cyan: "mascotPicker.color.cyan",
  blue: "mascotPicker.color.blue",
  purple: "mascotPicker.color.purple",
  pink: "mascotPicker.color.pink",
  blush: "mascotPicker.color.blush",
  peach: "mascotPicker.color.peach",
  butter: "mascotPicker.color.butter",
  pistachio: "mascotPicker.color.pistachio",
  mint: "mascotPicker.color.mint",
  aqua: "mascotPicker.color.aqua",
  sky: "mascotPicker.color.sky",
  periwinkle: "mascotPicker.color.periwinkle",
  lavender: "mascotPicker.color.lavender",
  lilac: "mascotPicker.color.lilac",
  wine: "mascotPicker.color.wine",
  rust: "mascotPicker.color.rust",
  olive: "mascotPicker.color.olive",
  forest: "mascotPicker.color.forest",
  petrol: "mascotPicker.color.petrol",
  navy: "mascotPicker.color.navy",
  midnight: "mascotPicker.color.midnight",
  indigo: "mascotPicker.color.indigo",
  plum: "mascotPicker.color.plum",
  berry: "mascotPicker.color.berry",
  scarlet: "mascotPicker.color.scarlet",
  blaze: "mascotPicker.color.blaze",
  citrus: "mascotPicker.color.citrus",
  lime: "mascotPicker.color.lime",
  volt: "mascotPicker.color.volt",
  laser: "mascotPicker.color.laser",
  electric: "mascotPicker.color.electric",
  ultraviolet: "mascotPicker.color.ultraviolet",
  magenta: "mascotPicker.color.magenta",
  hotpink: "mascotPicker.color.hotpink",
  white: "mascotPicker.color.white",
  silver: "mascotPicker.color.silver",
  grey: "mascotPicker.color.grey",
  graphite: "mascotPicker.color.graphite",
  black: "mascotPicker.color.black",
  sand: "mascotPicker.color.sand",
  taupe: "mascotPicker.color.taupe",
  brown: "mascotPicker.color.brown",
  bronze: "mascotPicker.color.bronze",
  copper: "mascotPicker.color.copper",
  brass: "mascotPicker.color.brass",
  ink: "mascotPicker.color.ink",
  tomato: "mascotPicker.color.tomato",
  tangerine: "mascotPicker.color.tangerine",
  honey: "mascotPicker.color.honey",
  jade: "mascotPicker.color.jade",
  turquoise: "mascotPicker.color.turquoise",
  cobalt: "mascotPicker.color.cobalt",
  violet: "mascotPicker.color.violet",
  rose: "mascotPicker.color.rose",
  ash: "mascotPicker.color.ash",
  cream: "mascotPicker.color.cream",
} as const satisfies Record<MascotColorName, LocaleKey>;

export function mascotPresetLabel(name: MascotColorName): LocaleKey {
  return MASCOT_COLOUR_LABEL[name];
}

export interface MascotPresetGroup {
  group: MascotColorGroup;
  label: LocaleKey;
  swatches: { id: string; name: MascotColorName; hex: string; label: LocaleKey }[];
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
