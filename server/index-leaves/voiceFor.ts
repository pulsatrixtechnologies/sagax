// @ts-nocheck
/** voiceFor (#1388). Pure move from server/index.ts. */
import { ELEVENLABS_VOICE_SERVER_ENGINE, FISH_VOICE_SERVER_ENGINE, inheritedVoicePreference } from "../../shared/voice-mode.ts";
import { effectiveVoiceChoice } from "../../shared/voice-providers.ts";
import * as tts from "../tts/index.ts";
import type { AppConfig } from "../config.ts";
export type Host = Record<string, any>;

/** The voice of a bot's voice note (#9673): the one picked for the bot, else
 * its owner's default, for the provider this server speaks notes with.
 * Undefined leaves the server's own setting. */
export function botNoteVoice(host: Host, bot: { id: string; voice?: string }, ownerPrincipalId: string): string | undefined {
  const preference = host.IDENTITY.kind === "perspicax" ? host.voiceModeDeps.preference?.({ principalId: ownerPrincipalId }) : undefined;
  if (preference === undefined) return bot.voice;
  const provider = tts.voiceProvider(host.cfg);
  const spoken = inheritedVoicePreference(preference, preference, bot.id, bot.voice ? { provider, voice: bot.voice } : undefined);
  return effectiveVoiceChoice(spoken, bot.id).voices[provider] || bot.voice;
}

/** One voice note, spoken with the person's own keys where they have them. */
export function createSpeakVoiceNote(getConfig: () => AppConfig, voiceFor: ReturnType<typeof createVoiceFor>) {
  return async ({ text, voice, principalId, organizationXaiGiven }: { text: string; voice: string | undefined; principalId: string | null; organizationXaiGiven: boolean }) => {
    try {
      const resolved = await voiceFor(getConfig(), principalId, organizationXaiGiven);
      const audio = await tts.speak(resolved.cfg, text, voice, undefined, resolved.access);
      return { bytes: Buffer.from(audio.bytes), mime: audio.mime };
    } catch (error) {
      if (error instanceof tts.NoVoiceConfigured) return { error: { status: 409, message: error.message } };
      if (error instanceof tts.XaiVoiceNotGiven) return { error: { status: 403, message: error.message, cause: error.code } };
      const status = (error as { status?: number }).status;
      if (typeof status === "number" && status >= 400 && status < 500) {
        return { error: { status, message: error instanceof Error ? error.message : "voice note failed" } };
      }
      throw error;
    }
  };
}

export function createVoiceFor(getHost: () => Host): any {
async function voiceFor(cfg: AppConfig, principalId: string | null | undefined, organizationXaiGiven: boolean): Promise<{ cfg: AppConfig; access: tts.VoiceKeyAccess }> {
  const host = getHost();
  const owner = host.providerAccountOwner(principalId);
  const own = owner === null ? {} : Object.fromEntries(await Promise.all((["elevenlabs", "fish", "xai"] as const).map(async (provider) =>
    [provider, await host.providerAccounts.key(owner, provider).catch(() => undefined)])));
  return { cfg: host.withPersonalVoiceKeys(host.cfg, own), access: {
    xaiKeyGiven: own.xai ? true : organizationXaiGiven,
    elevenlabsKeyGiven: Boolean(own.elevenlabs) || host.serverEngineAllowedFor(principalId ?? "", ELEVENLABS_VOICE_SERVER_ENGINE),
    fishKeyGiven: Boolean(own.fish) || host.serverEngineAllowedFor(principalId ?? "", FISH_VOICE_SERVER_ENGINE)
  } };

}
  return voiceFor;
}
