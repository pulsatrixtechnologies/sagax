// The speech a bot answers for the person reading it, with Auto resolved to
// the provider that serves that person. One copy for the two readers: the
// admin bot page (server/org/org-admin-bots.ts) and the shared-bot profile,
// so Auto is not reported as xAI when another provider serves the person. A
// failure to resolve leaves the spoken-voice fallback, which is xAI.
import { botSpeech, inheritedVoicePreference, type BotOwnVoice, type BotSpeech } from "../../shared/voice-mode.ts";
import type { VoiceTtsProvider } from "../../shared/voice-providers.ts";
import type { AppConfig } from "../config.ts";
import { voiceProvider } from "../tts/index.ts";
import type { VoiceModeDeps, VoiceSpeaker } from "./voice-mode-types.ts";

export async function sharedBotSpeech(
  preference: unknown,
  bot: { id: string; voiceLanguage?: string; voiceSpeed?: unknown; persona?: unknown },
  autoProvider: () => Promise<VoiceTtsProvider | undefined>,
): Promise<BotSpeech> {
  let resolved: VoiceTtsProvider | undefined;
  try { resolved = await autoProvider(); } catch { resolved = undefined; }
  return botSpeech(preference, bot.id, bot.voiceLanguage, { voiceSpeed: bot.voiceSpeed, persona: bot.persona }, resolved);
}

/** The preference a bot speaks by for a listener: on an organization
 * server its voice comes from the bot and its owner (#9673). Elsewhere
 * there is one person, and theirs is kept as it is. */
export function botListenerPreference(
  deps: { organization?: boolean; preference?(speaker: { principalId: string }): unknown },
  listener: unknown,
  bot: { botId: string; ownerPrincipalId?: string; ownVoice?: BotOwnVoice },
): unknown {
  if (!deps.organization || !deps.preference || !bot.botId || !bot.ownerPrincipalId) return listener;
  return inheritedVoicePreference(listener, deps.preference({ principalId: bot.ownerPrincipalId }), bot.botId, bot.ownVoice);
}

/** The voice set on a bot's record, in the catalogue of this server's voice
 * provider (#9673). */
export function botOwnVoice(bot: { voice?: string }, cfg: AppConfig): BotOwnVoice | undefined {
  return bot.voice ? { provider: voiceProvider(cfg), voice: bot.voice } : undefined;
}

/** #2125: the bot's voice chat speed and language (bot panel), applied to
 * its speech, and #9673 the voice set on it. */
export function botVoiceChat(bot: { voice?: string; voiceSpeed?: number; voiceLanguage?: string }, cfg: AppConfig): { speed?: number; language?: string; ownVoice?: BotOwnVoice } {
  const ownVoice = botOwnVoice(bot, cfg);
  return {
    ...(bot.voiceSpeed !== undefined ? { speed: bot.voiceSpeed } : {}),
    ...(bot.voiceLanguage !== undefined ? { language: bot.voiceLanguage } : {}),
    ...(ownVoice ? { ownVoice } : {}),
  };
}

/** A bot's speech for the person calling it (the agent API, #4236). */
export function callerBotSpeech(
  deps: {
    voiceModeDeps: VoiceModeDeps;
    voiceModeRoutes: { autoSpeakingProvider(speaker: VoiceSpeaker): Promise<VoiceTtsProvider | undefined> };
    voiceSpeakerOf(principalId: string): VoiceSpeaker;
    effectiveBotOwner(bot: { ownerUserId?: unknown }): string;
  },
  principalId: string,
  bot: { id: string; ownerUserId?: unknown; voice?: string; voiceLanguage?: string; voiceSpeed?: unknown; soul?: unknown },
): Promise<BotSpeech> {
  const { voiceModeDeps } = deps;
  const provider = voiceModeDeps.legacyChoice?.({ principalId })?.provider;
  const preference = botListenerPreference(voiceModeDeps, voiceModeDeps.preference?.({ principalId }), {
    botId: bot.id, ownerPrincipalId: deps.effectiveBotOwner(bot), ownVoice: bot.voice && provider ? { provider, voice: bot.voice } : undefined,
  });
  return sharedBotSpeech(preference, { id: bot.id, voiceLanguage: bot.voiceLanguage, voiceSpeed: bot.voiceSpeed, persona: bot.soul },
    () => deps.voiceModeRoutes.autoSpeakingProvider(deps.voiceSpeakerOf(principalId)));
}
