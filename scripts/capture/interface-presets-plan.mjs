/** Shot list for the presets screen. The worn files keep their original
 * names. Custom and the confirmation are extra files, light and dark,
 * English and French. The browser is system Chrome, headless. */

export const PRESET_CAPTURE_SKINS = [
  { id: "pulsatrix-light", label: "light" },
  { id: "pulsatrix", label: "dark" },
];

export const PRESET_CAPTURE_LANGS = ["en", "fr"];

export const PRESET_CAPTURE_STATES = ["worn", "custom", "confirm"];

export function presetCaptureFile(skinLabel, lang, state) {
  const extra = state === "worn" ? "" : `-${state}`;
  return `interface-presets-${skinLabel}-${lang}${extra}.png`;
}

export function presetCaptureShots() {
  const shots = [];
  for (const skin of PRESET_CAPTURE_SKINS) {
    for (const lang of PRESET_CAPTURE_LANGS) {
      for (const state of PRESET_CAPTURE_STATES) {
        shots.push({
          skinId: skin.id,
          skinLabel: skin.label,
          lang,
          state,
          file: presetCaptureFile(skin.label, lang, state),
        });
      }
    }
  }
  return shots;
}

export function presetCaptureFiles() {
  return presetCaptureShots().map((shot) => shot.file);
}

/** Default launch. A caller may pass an executable path instead. */
export function presetCaptureLaunch() {
  return { channel: "chrome", headless: true };
}
