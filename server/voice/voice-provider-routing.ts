import { vendorsForKeyUse } from "../../shared/provider-catalog.ts";
import { autoSpeechProviders, isCatalogVoiceProvider, providerOrder, type EffectiveVoiceChoice, type VoiceProviderId } from "../../shared/voice-providers.ts";
import type { DeviceAskContext } from "../desktop/desktop-bridge.ts";
import { carryKey, issuedKey, type MediaProviderSource } from "../media/provider-sources.ts";
import { createOpenAiStt } from "../tts/openai-stt.ts";
import { createOpenAiVoice } from "../tts/openai-voice.ts";
import { candidateProvider, voiceKeyAuth, type VoiceKeyAuth, type VoiceKeyCandidate, type VoiceKeys } from "./voice-keys.ts";
import type { VoiceModeDeps, VoiceProviderAdapter, VoiceSpeaker } from "./voice-mode-types.ts";

export interface VoiceCandidate extends VoiceKeyCandidate {
  adapter?: VoiceProviderAdapter;
}

export function voiceAdapter(deps: VoiceModeDeps, candidate: VoiceCandidate): VoiceProviderAdapter | undefined {
  const provider = candidateProvider(candidate);
  return candidate.adapter ?? (isCatalogVoiceProvider(provider) ? undefined : deps[provider]);
}

/** Bind the HTTP adapter to the model and credential of this request and use.
 * Eligibility already verified the catalog capability. The computer has no
 * /models/:id check and no socket. A model server whose model announces a
 * stream (`source.streams`) hears or speaks through it, by the same listen
 * and speech sockets as a hosted provider; the others take one recording,
 * or say one sentence, per request. */
function catalogVoiceCandidate(source: MediaProviderSource, use: "speech" | "transcription", speaker: VoiceSpeaker): VoiceCandidate | undefined {
  if (!isCatalogVoiceProvider(source.id)) return undefined;
  const stream = source.streams?.[0];
  const adapter = use === "speech"
    ? createOpenAiVoice({ api: source.baseUrl, ttsModel: source.model, catalog: true, ...(stream ? { stream } : {}) })
    : createOpenAiStt({ api: source.baseUrl, fileModel: source.model, catalog: true, ...(stream ? { stream, streamModel: source.model } : {}) });
  const { payer } = source;
  // the key is read when the candidate is tried: a computer's is issued then
  const candidate: VoiceCandidate = {
    provider: source.id, ...(source.id !== "computer" ? { providerLabel: source.label } : {}), key: "", last4: null,
    via: payer === "org" ? "org-key" : speaker.principalId ? "speaker-key" : "server",
    source: payer === "computer" ? "computer" : payer === "org" ? "org-key" : "server",
    ...(payer === "me" && speaker.principalId ? { payerPrincipalId: speaker.principalId } : {}),
    adapter: "transcribe" in adapter ? { transcribe: adapter.transcribe, ...(stream ? { openTranscription: adapter.openTranscription } : {}) }
      : { listVoices: adapter.listVoices, synthesize: adapter.synthesize, synthesizeStream: adapter.synthesizeStream, ...(stream ? { openSpeech: adapter.openSpeech } : {}) },
  };
  return carryKey(candidate, source);
}

export async function voiceProviderRoutes(
  deps: VoiceModeDeps,
  speaker: VoiceSpeaker,
  choice: Pick<EffectiveVoiceChoice, "tts" | "stt"> & Partial<Pick<EffectiveVoiceChoice, "ttsBackup" | "sttBackup">>,
  resolved: VoiceKeys,
  options: { list?: boolean; device?: DeviceAskContext; signal?: AbortSignal },
) {
  const byProvider = new Map<VoiceProviderId, VoiceCandidate[]>();
  if (resolved.ok) byProvider.set("xai", resolved.keys);
  const enabled = !speaker.disabled && (resolved.ok || resolved.cause !== "payer_disabled");
  if (enabled && deps.providerKeys) {
    for (const provider of autoSpeechProviders) {
      if (provider === "xai" || !deps[provider]) continue;
      let found: VoiceKeyCandidate[];
      try { found = await deps.providerKeys(provider, speaker); } catch { continue; }
      const keys = found.filter((candidate) => candidate.key).map((candidate) => ({ ...candidate, provider }));
      if (keys.length) byProvider.set(provider, keys);
    }
  }

  const role = async <P extends VoiceProviderId>(use: "speech" | "transcription", picked: "auto" | P, defaults: readonly P[], backup?: P) => {
    const serving = new Map<P, VoiceCandidate[]>();
    for (const provider of defaults) {
      const keys = byProvider.get(provider)?.filter((candidate) => {
        const adapter = voiceAdapter(deps, candidate);
        return use === "speech" ? adapter?.synthesize || adapter?.synthesizeStream : adapter?.transcribe || adapter?.openTranscription;
      });
      if (keys?.length) serving.set(provider, keys);
    }
    // D-20261215-007: a computer or a server chosen as the backup is read as a chosen one is
    const local = [picked, backup].filter((provider): provider is P => provider !== undefined && isCatalogVoiceProvider(provider));
    if (enabled && deps.mediaSourcesFor && (options.list || local.length)) {
      // A status read lists the catalog: no computer grant is issued until a voice is used.
      const list = options.list === true;
      const only = !list && local.length === 1 ? { provider: local[0] } : {};
      const sources = await deps.mediaSourcesFor(speaker.principalId || null, use, options.device, { list, ...only, ...(options.signal ? { signal: options.signal } : {}) }).catch(() => []);
      for (const source of sources) {
        const candidate = catalogVoiceCandidate(source, use, speaker);
        if (!candidate) continue;
        const provider = candidate.provider as P;
        const keys = serving.get(provider) ?? [];
        keys.push(candidate);
        serving.set(provider, keys);
      }
    }
    const keys = providerOrder(picked, [...serving.keys()], defaults, backup).flatMap((provider) => serving.get(provider)!);
    return { keys, serving };
  };
  const [speech, hearing] = await Promise.all([
    role("speech", choice.tts, autoSpeechProviders, choice.ttsBackup),
    role("transcription", choice.stt, vendorsForKeyUse("transcription"), choice.sttBackup),
  ]);
  return { resolved, byProvider, speech, hearing, ttsKeys: speech.keys, sttKeys: hearing.keys };
}

/** A voice that needs no key of the person: an installed one, their computer or a model server. */
export function isUnkeyedVoice(provider: "auto" | VoiceProviderId): boolean {
  return provider === "system" || provider === "chatterbox" || isCatalogVoiceProvider(provider);
}

/** #6331 (D-20261130-012): a call's speech starts on the selected voice's
 * keys; the other providers stay the silent fallback when its keys give way. */
export function callSpeechKeys(
  picked: "auto" | VoiceProviderId,
  serving: ReadonlyMap<VoiceProviderId, readonly VoiceCandidate[]>,
  keys: readonly VoiceCandidate[],
): VoiceCandidate[] {
  if (!keys.length || picked === "auto" || isCatalogVoiceProvider(picked)) return [...keys];
  const own = serving.get(picked);
  return own?.length ? [...own, ...keys.filter((candidate) => candidateProvider(candidate) !== picked)] : [...keys];
}

/** One provider's credentials on a phone line. `key` is left out for a
 * computer and for a declared server: the server that holds their address
 * is the one that reaches them, so their key has no use anywhere else. */
export interface PhoneVoiceCredential {
  source: string;
  auth: VoiceKeyAuth;
  key?: string;
}

/** One provider's chain for a phone line, in the voice route's order.
 * The xAI chain is not here: the phone answer already lists it, and this
 * list must not rebuild it. */
export interface PhoneVoiceChain {
  provider: string;
  voice_keys: PhoneVoiceCredential[];
}

/** How long a phone answer waits on a declared speech server before it
 * names the other providers without it. */
export const PHONE_SOURCE_WAIT_MS = 1_500;

/** The speech chains of every provider except xAI, from the same route the
 * app uses (`voiceProviderRoutes` with `list`, so a computer grant is not
 * issued). Who is served is that route's own rule and nothing more: a
 * person who is turned off gets nothing, and a person the organization gave
 * no xAI voice keeps their computer and their own keys, as in the app. A
 * declared server that does not answer in time is left out alone. */
export async function phoneVoiceChains(
  deps: VoiceModeDeps,
  speaker: VoiceSpeaker,
  resolved: VoiceKeys,
  waitMs = PHONE_SOURCE_WAIT_MS,
): Promise<PhoneVoiceChain[]> {
  const routes = await voiceProviderRoutes(deps, speaker, { tts: "auto", stt: "auto" }, resolved, { list: true, signal: AbortSignal.timeout(waitMs) });
  const chains: PhoneVoiceChain[] = [];
  for (const [provider, candidates] of routes.speech.serving) {
    if (provider === "xai" || !candidates.length) continue;
    chains.push({
      provider,
      voice_keys: candidates.map((candidate) => {
        const key = isCatalogVoiceProvider(provider) ? "" : issuedKey(candidate);
        return { source: candidate.source, auth: voiceKeyAuth(candidate), ...(key ? { key } : {}) };
      }),
    });
  }
  return chains;
}

/** At the spending cap, voice from a local source keeps working through the
 * person's own computer or a computer shared with them. Paid voice stays
 * blocked (D-20261202-015, D-20261203-023). */
export function withinVoiceBudget(deps: VoiceModeDeps, keys: VoiceCandidate[]): VoiceCandidate[] {
  try { deps.assertWithinBudget?.(); } catch (error) {
    const free = keys.filter((candidate) => candidate.source === "computer");
    if (!free.length) throw error;
    return free;
  }
  return keys;
}
