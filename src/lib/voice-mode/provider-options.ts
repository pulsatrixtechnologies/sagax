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
import { displayVoiceName } from "../../../shared/voice-name";
import {
  VOICE_TTS_CALL_ANNOUNCEMENTS,
  VOICE_TTS_ANNOUNCED_SPEEDS,
  VOICE_TTS_ANNOUNCED_LANGUAGE_CODES,
  isCatalogVoiceProvider,
  isLocalSpeechVoiceProvider,
  voiceProviderLabel,
  type VoiceTtsChoice,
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

/** The name a person sees. A model-server name gains a capital. A name that
 * already has one, or a provider's own label, does not. */
export function shownVoiceName(label: string, options?: { provider?: VoiceTtsChoice | null; own?: boolean }): string {
  const provider = options?.provider;
  const ownLabel = options?.own === true || (provider != null && provider !== "auto" && !isLocalSpeechVoiceProvider(provider));
  return displayVoiceName(label, { ownLabel });
}

export function voiceOptionLabel(voice: VoiceOption, provider?: VoiceTtsChoice | null): string {
  const name = shownVoiceName(voice.label, { provider, own: voice.own });
  return voice.isDefault ? t("voiceProviders.namedDefault", { voice: name }) : name;
}

/** A provider's name on the voice screens: the status' label when it carries
 * one, else the shared name (one name per provider, wherever it is shown). */
export function providerLabel(provider: VoiceTtsProvider, labels?: { labels?: Partial<Record<string, string>> } | null): string {
  if (provider === "computer") return t("providers.payer.computer");
  if (isCatalogVoiceProvider(provider)) return labels?.labels?.[provider] ?? t("providers.page.server");
  if (provider === "system") return t("voice.engine.system");
  if (provider === "chatterbox") return t("voice.engine.chatterbox");
  return voiceProviderLabel(provider);
}
