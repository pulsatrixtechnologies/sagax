// What a TTS provider announces for the call panel (#5982, M-20261130-015):
// speeds and languages. Voices already come from listVoices. A missing
// option is hidden in the panel.
import {
  VOICE_MODE_LANGUAGES,
  VOICE_MODE_SPEEDS,
  type VoiceModeLanguage,
} from "../../../shared/voice-mode";
import type { VoiceTtsProvider } from "../../../shared/voice-providers";

export interface ProviderCallOptions {
  speeds: readonly number[] | null;
  languages: readonly VoiceModeLanguage[] | null;
}

/** Speeds and languages the chosen TTS provider announces. */
export function providerCallOptions(provider: VoiceTtsProvider | "auto" | undefined): ProviderCallOptions {
  // System and local Chatterbox voices: no speed/language control in-app.
  if (provider === "system" || provider === "chatterbox") {
    return { speeds: null, languages: null };
  }
  // Fish / ElevenLabs: speed yes, language follows the voice / auto only.
  if (provider === "fish" || provider === "elevenlabs") {
    return { speeds: VOICE_MODE_SPEEDS, languages: VOICE_MODE_LANGUAGES.filter((l) => l.code === "auto") };
  }
  // xAI, OpenAI, and Auto (resolved later): full list.
  return { speeds: VOICE_MODE_SPEEDS, languages: VOICE_MODE_LANGUAGES };
}
