// @ts-nocheck
/** voiceProviderKeys (#1388). Pure move from server/index.ts. */
import { ELEVENLABS_VOICE_SERVER_ENGINE, FISH_VOICE_SERVER_ENGINE } from "../../shared/voice-mode.ts";
export type Host = Record<string, any>;

/** The installation's own key of a voice provider (config.json): Fish's,
 * ElevenLabs' (the cloud plan's included voice too), OpenAI's model key. */
function installationKey(host: Host, provider: string): string | undefined {
  return (provider === "openai" ? host.cfg.openai?.key : provider === "fish" ? host.cfg.tts?.fishKey : host.voiceCredential(host.cfg.tts?.key)?.token)?.trim();
}

/** The engine Perspicax gives a person (sagax_server_engines) for the
 * organization's key of a voice provider. */
function grantOf(host: Host, provider: string): string {
  return provider === "elevenlabs" ? ELEVENLABS_VOICE_SERVER_ENGINE : provider === "fish" ? FISH_VOICE_SERVER_ENGINE : host.VOICE_SERVER_ENGINE;
}

function installationKeyAllowed(host: Host, principalId: string | null, provider: string): boolean {
  return host.IDENTITY.kind !== "perspicax" || Boolean(principalId &&
    host.voiceModeDeps.orgMeansForMembers?.() === true && host.serverEngineAllowedFor(principalId, grantOf(host, provider)));
}

/** #5742 review 2: the voice providers no engine reads (ElevenLabs, Fish)
 * whose installation key may serve this person, read as voiceProviderKeys
 * reads them: each one saved on a solo server, each one Perspicax gives the
 * person on an organization server. For GET /api/me/providers/catalog. */
export function installationVoiceKeys(host: Host, principalId: string | null): string[] {
  return ["elevenlabs", "fish"].filter((provider) => installationKey(host, provider) && installationKeyAllowed(host, principalId, provider));
}

export function createVoiceProviderKeys(getHost: () => Host): any {
async function voiceProviderKeys(provider: Exclude<VoiceTtsProvider, "xai">, speaker: VoiceSpeaker) {
  const host = getHost();

  if (speaker.disabled) return [];
  if (provider === "system" || provider === "chatterbox") {
    const available = provider === "system" ? host.systemVoicesAvailable() : Boolean(host.cfg.tts?.baseUrl?.trim());
    return available ? [{ key: `local-${provider}`, via: "server", source: "server", last4: null, provider }] : [];
  }
  const serverKey = installationKey(host, provider);
  if (host.IDENTITY.kind !== "perspicax") {
    const key = await host.providerAccounts.key(undefined, provider).catch(() => undefined) || serverKey;
    return key ? [{ key, via: "server", source: "server", last4: host.keyLast4(key), provider }] : [];
  }
  if (speaker.disabled || !speaker.principalId) return [];
  const keys: VoiceKeyCandidate[] = [];
  const owner = host.providerAccountOwner(speaker.principalId);
  const personal = owner ? await host.providerAccounts.key(owner, provider).catch(() => undefined) : undefined;
  if (personal) keys.push({ key: personal, via: "speaker-key", source: "perspicax-key", last4: host.keyLast4(personal), payerPrincipalId: speaker.principalId, provider });
  if (serverKey && installationKeyAllowed(host, speaker.principalId, provider)) keys.push({ key: serverKey, via: "org-key", source: "org-key", last4: host.keyLast4(serverKey), provider });
  return keys;

}
  return voiceProviderKeys;
}
