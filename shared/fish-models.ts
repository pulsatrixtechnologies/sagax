/** The first model remains the default for existing installations. */
export const FISH_TTS_MODELS = ["s2.1-pro", "s2.1-pro-free", "s3-pro-free"] as const;
export type FishTtsModel = (typeof FISH_TTS_MODELS)[number];
