// Two-word character traits for the voices the app already knows (xAI,
// OpenAI, and OpenAI's live voices). The words live in the locale catalogs.
// ElevenLabs and any other provider keep the description they send.
import type { LocaleKey } from "@/locales";
import { t } from "@/lib/i18n";
import { fallbackVoiceId, isLocalSpeechVoiceProvider } from "../../../shared/voice-providers";

const XAI_TRAITS = {
  ara: "voiceTrait.xai.ara",
  eve: "voiceTrait.xai.eve",
  leo: "voiceTrait.xai.leo",
  rex: "voiceTrait.xai.rex",
  sal: "voiceTrait.xai.sal",
  gork: "voiceTrait.xai.gork",
} as const satisfies Record<string, LocaleKey>;

const OPENAI_TRAITS = {
  marin: "voiceTrait.openai.marin",
  cedar: "voiceTrait.openai.cedar",
  alloy: "voiceTrait.openai.alloy",
  ash: "voiceTrait.openai.ash",
  ballad: "voiceTrait.openai.ballad",
  coral: "voiceTrait.openai.coral",
  echo: "voiceTrait.openai.echo",
  fable: "voiceTrait.openai.fable",
  nova: "voiceTrait.openai.nova",
  onyx: "voiceTrait.openai.onyx",
  sage: "voiceTrait.openai.sage",
  shimmer: "voiceTrait.openai.shimmer",
  verse: "voiceTrait.openai.verse",
  gleam: "voiceTrait.openai.gleam",
  meridian: "voiceTrait.openai.meridian",
  quartz: "voiceTrait.openai.quartz",
  ripple: "voiceTrait.openai.ripple",
  vesper: "voiceTrait.openai.vesper",
  willow: "voiceTrait.openai.willow",
  stone: "voiceTrait.openai.stone",
  delta: "voiceTrait.openai.delta",
  cinder: "voiceTrait.openai.cinder",
  beacon: "voiceTrait.openai.beacon",
  bossa: "voiceTrait.openai.bossa",
  tempo: "voiceTrait.openai.tempo",
} as const satisfies Record<string, LocaleKey>;

/** The catalog trait for a known voice, in the app's language. Undefined
 * when this provider keeps its own description (ElevenLabs) or the id is
 * not in the fixed list. */
export function voiceTraitText(provider: string | undefined, id: string): string | undefined {
  if (provider === "elevenlabs") return undefined;
  const xai = XAI_TRAITS as Record<string, LocaleKey>;
  const openai = OPENAI_TRAITS as Record<string, LocaleKey>;
  const key = provider === "openai" ? openai[id]
    : provider === "xai" || provider === undefined ? xai[id]
    : provider === "auto" ? xai[id] ?? openai[id]
    : undefined;
  return key ? t(key) : undefined;
}

/** The voice id shown on the marked card and stored when it is picked: the
 * voice the provider speaks with when none is saved, or "" when the server
 * reads an empty voice as its own default (a local speech server). Undefined
 * when this provider has no default voice here. A voice the provider flags as
 * its default wins. With nothing named, ElevenLabs speaks the first voice its
 * key lists, so that one goes first; for a local speech server the empty id
 * stays empty, which is what the server reads as its own default. */
export function providerDefaultVoiceId(
  provider: string | undefined,
  voices: readonly { id: string; isDefault?: boolean }[],
): string | undefined {
  const flagged = voices.find((voice) => voice.isDefault && voice.id);
  if (flagged) return flagged.id;
  if (provider === "elevenlabs") return voices.find((voice) => voice.id)?.id;
  // No provider or Auto starts on xAI, whose default is Ara. A local speech
  // server has no built-in default: its voices come from its own catalog, and
  // when that names none the empty id is its default.
  if (!provider || provider === "auto") return fallbackVoiceId("xai", "");
  if (isLocalSpeechVoiceProvider(provider as never)) return "";
  const fallback = fallbackVoiceId(provider, "");
  if (fallback === undefined) return undefined;
  return voices.some((voice) => voice.id === fallback) ? fallback : undefined;
}

/** The voice an arrow key lands on in the two-column grid. Left and right
 * move one card; up and down move one row. The ends stay put. */
export function voiceCardStep(ids: readonly string[], current: string, key: string): string | undefined {
  const index = ids.indexOf(current);
  if (index < 0) return undefined;
  const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : key === "ArrowDown" ? 2 : key === "ArrowUp" ? -2 : 0;
  if (!step) return undefined;
  return ids[Math.max(0, Math.min(ids.length - 1, index + step))];
}
