// The desktop's look, as a personal computer hands it to the paired phone
// (Settings > Appearance > Same as my computer on the iOS companion).
//
// An organization server keeps these keys in the person's preferences
// (shared/user-preferences.ts, /api/me/preferences). A personal computer has
// no person record, so its desktop app keeps a copy of just these appearance keys
// at /api/me/appearance (server/routes/desktop-appearance.ts): the renderer
// writes it from localStorage, the phone reads it, and the phone may write a
// new choice back, which the renderer then applies (src/lib/desktop-appearance-sync.ts).
//
// The id lists repeat src/lib/skins.ts SKIN_IDS and src/lib/fonts.ts
// FONT_IDS (the server does not load renderer modules);
// shared/desktop-appearance.test.ts keeps them equal.

import { parseCustomTint } from "../src/lib/custom-tint.ts";
import { MAX_PREFERENCE_VALUE } from "./user-preferences.ts";
import { VOICE_MODE_STORAGE_KEY } from "./voice-mode.ts";

export const DESKTOP_APPEARANCE_PATH = "/api/me/appearance";

export const APPEARANCE_SKIN_IDS = [
  "pulsatrix", "pulsatrix-light", "midnight", "atelier", "foundry", "lagoon",
  "graphite", "linen", "dusk", "daylight", "retro98", "meadow",
  "claude-light", "claude-dark",
  "reference-light", "reference-dark",
  "dots-light", "dots-dark",
  "sagax-light", "sagax-dark",
] as const;

// The skins only the iPhone app draws (src/lib/skin-families.ts PHONE_SKINS):
// the desktop wears its default instead and hands the choice over unchanged.
export const APPEARANCE_PHONE_SKIN_IDS = ["duet-light", "duet-dark"] as const;

// The colours and Windows editions laid over a skin (src/lib/skin-families.ts SKIN_TINT_IDS).
export const APPEARANCE_TINT_IDS = [
  "red", "pink", "blue", "green", "yellow",
  "aurore", "ocean", "neon", "foret",
  "cyberpunk", "sunset", "nordic", "candy",
  "xp", "vista", "win7", "win8", "win81", "win10", "win11",
] as const;

// src/lib/skin-families.ts SKIN_TEXTURES, "none" aside (absent = none).
export const APPEARANCE_TEXTURE_IDS = ["grain", "fine", "paper", "grid", "mesh", "dots", "lines", "frost"] as const;

export const APPEARANCE_FONT_IDS = ["skin", "system", "inter", "poppins", "serif"] as const;

// `omb-skin-mode` ("auto"): the skin follows the system between its
// variant's light and dark skins (src/lib/skin-families.ts). `omb-skin`
// always holds the skin worn now, so an older phone reads it unchanged.
// `omb-skin-tint`: the colour or Windows edition laid over it, absent for the
// family's own look, or a custom colour, duo-tone or mood with its colours
// (src/lib/custom-tint.ts, M-20261119-073); a phone that does not know it
// shows the base skin.
// `omb-skin-depth` ("full": the colour reaches every surface) and
// `omb-skin-texture` (a texture over the ground) follow the same way.
// `sagax.hdMascots.v1` ("on" | "off", absent is on; src/lib/hd-mascots-preference.ts):
// Settings > Appearance > Mascots > HD mascots, so the phone's switch and the
// desktop's follow each other on a personal computer as on an organization server.
// `omb.voiceMode.v1` (shared/voice-mode.ts): who speaks and who listens. A
// personal computer keeps it in the desktop's own page, so the phone never
// knew the provider chosen there and called on Auto (#10208).
export const DESKTOP_APPEARANCE_KEYS = ["omb-skin", "omb-skin-mode", "omb-skin-tint", "omb-skin-depth", "omb-skin-texture", "omb-font", "omb.retro98.on", "omb.retro98.unlocked", "sagax.hdMascots.v1", VOICE_MODE_STORAGE_KEY] as const;

export type DesktopAppearanceKey = (typeof DESKTOP_APPEARANCE_KEYS)[number];
export type DesktopAppearance = Partial<Record<DesktopAppearanceKey, string>>;

const SKINS: ReadonlySet<string> = new Set([...APPEARANCE_SKIN_IDS, ...APPEARANCE_PHONE_SKIN_IDS]);
const FONTS: ReadonlySet<string> = new Set(APPEARANCE_FONT_IDS);
const TINTS: ReadonlySet<string> = new Set(APPEARANCE_TINT_IDS);
const TEXTURES: ReadonlySet<string> = new Set(APPEARANCE_TEXTURE_IDS);

function jsonObject(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

function validValue(key: DesktopAppearanceKey, value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (key === "omb-skin") return SKINS.has(value);
  if (key === "omb-font") return FONTS.has(value);
  if (key === "omb-skin-mode") return value === "auto";
  if (key === "omb-skin-tint") return TINTS.has(value) || parseCustomTint(value) !== null;
  if (key === "omb-skin-depth") return value === "full";
  if (key === "omb-skin-texture") return TEXTURES.has(value);
  if (key === "sagax.hdMascots.v1") return value === "on" || value === "off";
  if (key === VOICE_MODE_STORAGE_KEY) return value.length <= MAX_PREFERENCE_VALUE && jsonObject(value);
  return value === "1";
}

/** Keep the appearance keys with valid values; drop everything else. */
export function cleanDesktopAppearance(input: unknown): DesktopAppearance {
  const out: DesktopAppearance = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  const record = input as Record<string, unknown>;
  for (const key of DESKTOP_APPEARANCE_KEYS) {
    if (validValue(key, record[key])) out[key] = record[key] as string;
  }
  return out;
}

export function sameAppearance(a: DesktopAppearance, b: DesktopAppearance): boolean {
  return DESKTOP_APPEARANCE_KEYS.every((key) => a[key] === b[key]);
}
