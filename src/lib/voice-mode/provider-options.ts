import { t } from "@/lib/i18n";
import type { VoiceOption } from "./api";
// Speeds and languages for the call panel (#5982, M-20261130-015): read from
// what each TTS provider announces on its own definition
// (shared/voice-providers.ts VOICE_TTS_CALL_ANNOUNCEMENTS), the same one-list
// pattern as shared/provider-catalog.ts. Voices already come from listVoices.
// A missing option is hidden in the panel. No if-chain on provider names.
import {
  VOICE_MODE_LANGUAGES,
  type VoiceModeLanguage,
} from "../../../shared/voice-mode";
import {
  VOICE_TTS_CALL_ANNOUNCEMENTS,
  VOICE_TTS_ANNOUNCED_SPEEDS,
  VOICE_TTS_ANNOUNCED_LANGUAGE_CODES,
  type VoiceTtsProvider,
} from "../../../shared/voice-providers";

export interface ProviderCallOptions {
  speeds: readonly number[] | null;
  languages: readonly VoiceModeLanguage[] | null;
}

function languagesForCodes(codes: readonly string[] | null): readonly VoiceModeLanguage[] | null {
  if (!codes) return null;
  const wanted = new Set(codes);
  const matched = VOICE_MODE_LANGUAGES.filter((language) => wanted.has(language.code));
  return matched.length ? matched : null;
}

/** Speeds and languages the chosen TTS provider announces on its definition. */
export function providerCallOptions(provider: VoiceTtsProvider | "auto" | undefined): ProviderCallOptions {
  // Auto (resolved later): full announced lists of the hosted providers.
  if (!provider || provider === "auto") {
    return {
      speeds: VOICE_TTS_ANNOUNCED_SPEEDS,
      languages: languagesForCodes(VOICE_TTS_ANNOUNCED_LANGUAGE_CODES),
    };
  }
  const announced = VOICE_TTS_CALL_ANNOUNCEMENTS[provider];
  return {
    speeds: announced?.speeds ?? null,
    languages: languagesForCodes(announced?.languages ?? null),
  };
}

export function voiceOptionLabel(voice: VoiceOption): string {
  return voice.isDefault ? t("voiceProviders.namedDefault", { voice: voice.label }) : voice.label;
}
