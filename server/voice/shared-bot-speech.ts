// The speech a bot answers for the person reading it, with Auto resolved to
// the provider that serves that person. One copy for the two readers: the
// admin bot page (server/org/org-admin-bots.ts) and the shared-bot profile,
// so Auto is not reported as xAI when another provider serves the person. A
// failure to resolve leaves the spoken-voice fallback, which is xAI.
import { botSpeech, type BotSpeech } from "../../shared/voice-mode.ts";
import type { VoiceTtsProvider } from "../../shared/voice-providers.ts";

export async function sharedBotSpeech(
  preference: unknown,
  bot: { id: string; voiceLanguage?: string; voiceSpeed?: unknown; persona?: unknown },
  autoProvider: () => Promise<VoiceTtsProvider | undefined>,
): Promise<BotSpeech> {
  let resolved: VoiceTtsProvider | undefined;
  try { resolved = await autoProvider(); } catch { resolved = undefined; }
  return botSpeech(preference, bot.id, bot.voiceLanguage, { voiceSpeed: bot.voiceSpeed, persona: bot.persona }, resolved);
}
