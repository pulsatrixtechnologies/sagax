import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { BotOwnVoice, VoiceModeRefusalCause, VoiceModeVia } from "../../shared/voice-mode.ts";
import type { SpeechStream, SpeechStreamHandlers, SynthesizeOptions, TranscriptionHandlers, TranscriptionStream } from "../tts/grok.ts";
import type { CredentialDecision, CredentialPolicy } from "../../shared/credential-resolver.ts";
import type { RealtimeVoiceMode } from "./realtime-call-host.ts";
import type { VoiceAudioTiming } from "./voice-timing.ts";
import type { VoiceProviderId, VoiceTtsProvider } from "../../shared/voice-providers.ts";
import type { MediaProviderSource, MediaSourceOptions } from "../media/provider-sources.ts";
import type { DeviceAskContext } from "../desktop/desktop-bridge.ts";
import type { VoiceKeyCandidate } from "./voice-keys.ts";
import type { ProviderKeyResult } from "../perspicax/perspicax-link.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { Audio, Voice } from "../tts/elevenlabs.ts";

export interface VoiceSpeaker {
  /** The person who speaks (principal id), "" for the solo operator's console. */
  principalId: string;
  /** Their Perspicax subject (organization server). */
  sub?: string;
  disabled?: boolean;
}

export interface VoiceTarget {
  botId: string;
  botName: string;
  threadId: string;
  /** The bot's owner (organization server), for the access card's audience. */
  ownerPrincipalId?: string;
  /** The voice set on the bot's record, when there is one (#9673). */
  ownVoice?: BotOwnVoice;
  /** #2125: the bot's own voice chat speed and language (bot panel > Voice chat).
   * When set they win over what the device sends. */
  speed?: number;
  language?: string;
}

export type VoiceKey =
  | { ok: true; key: string; via: VoiceModeVia; payerPrincipalId?: string }
  | { ok: false; cause: VoiceModeRefusalCause };

export type VoiceUsageModel = "grok-realtime" | "grok-tts" | "grok-stt" | "openai-tts" | "openai-stt" | "elevenlabs-tts" | "fish-tts" | "system-tts" | "chatterbox-tts" | "computer-tts" | "computer-stt" | "server-tts" | "server-stt";

export interface VoiceUsage {
  target: VoiceTarget;
  speaker: VoiceSpeaker;
  via: VoiceModeVia;
  payerPrincipalId?: string;
  model: VoiceUsageModel;
  /** characters spoken, or bytes of audio heard */
  input: number;
  /** whose key paid (2026-10-29): xAI when absent */
  provider?: VoiceProviderId;
  /** #4100: hearing for a listening session (`/voice/listen?purpose=listening`),
   * booked under listening rather than voice mode */
  purpose?: "listening";
}

/** One provider's voice and ears (2026-10-29), the shape of `deps.xai`:
 * what it lacks it does not offer (ElevenLabs only speaks). Every method
 * takes the key the route picked and throws this side's own words, sorted
 * by grokVoiceFailure. */
export interface VoiceProviderAdapter {
  listVoices?(key: string): Promise<Voice[]>;
  synthesize?(text: string, voice: string | undefined, key: string, options: SynthesizeOptions): Promise<Audio>;
  transcribe?(audio: Uint8Array, mime: string, key: string, language?: string, keyterms?: readonly string[], options?: { format?: boolean }): Promise<{ text: string; language?: string }>;
  synthesizeStream?(text: string, voice: string | undefined, key: string, options: SynthesizeOptions, signal?: AbortSignal): Promise<{ body: ReadableStream<Uint8Array>; sampleRate: number }>;
  /** a provider's own streaming voice socket (xAI); without it a live
   * call's voice runs over synthesizeStream (tts/http-speech-stream.ts) */
  openSpeech?(key: string, options: { voice?: string; speed?: number; language?: string }, handlers: SpeechStreamHandlers): SpeechStream;
  openTranscription?(key: string, options: { language?: string; endpointingMs?: number; keyterms?: readonly string[]; format?: boolean }, handlers: TranscriptionHandlers): TranscriptionStream;
  /** a cheap check of the key, before a live call's voice says ready */
  verify?(key: string): Promise<void>;
  warm?(key: string): void;
}

export interface VoiceModeDeps {
  organization: boolean;
  /** The person behind a request, or null for a caller who is not one (a local service). */
  speaker(auth: RequestAuth): VoiceSpeaker | null;
  /** The bot and thread the person talks to, or why not (404 hides a bot
   * they may not use, like every other bot route). */
  target(auth: RequestAuth, botId: string, threadId: string | undefined): VoiceTarget | { status: number; error: string };
  /** The organization's (or solo server's) xAI key. */
  serverKey(): string | undefined | Promise<string | undefined>;
  /** The speaker's own keys listed in Perspicax (names only). */
  hasOwnKey(sub: string): boolean;
  /** Organization server: the speaker's own xAI voice key saved in Sagax
   * (My voice keys, server/voice/person-voice-keys.ts). It comes first among
   * API keys: the person added it for their voice. */
  personalKey?(speaker: VoiceSpeaker): string | undefined;
  /** The person's connected Grok account, when they have one. Calls and
   * live voice try it before any API key. Absent: API keys only, as before.
   * The token is never logged. */
  grokAccount?(speaker: VoiceSpeaker): Promise<string | undefined> | string | undefined;
  /** Organization server, #5200: the organization's Grok account
   * (server/voice/org-grok-account.ts), the sign-in the organization
   * named. It comes after everything of the person's and before the
   * organization's key, for the people that key may serve. Absent or
   * nothing: the order is as before. The token is never logged. */
  orgAccount?(speaker: VoiceSpeaker): Promise<string | undefined> | string | undefined;
  /** Organization server, 2026-10-16: whether the organization's xAI key
   * may serve this speaker's voice (`sagax_server_engines`). Absent: yes. */
  serverKeyAllowed?(speaker: VoiceSpeaker): boolean;
  /** #5675: org-wide, whether org voice means (org-account, org-key) may
   * serve a member's personal voice. True only when Perspicax admin set
   * `voice_allow_org_for_members`. Absent: off (person means only). */
  orgMeansForMembers?(): boolean;
  resolveOwnKey(sub: string): Promise<ProviderKeyResult>;
  /** An organization admin: their access card also names the organization's key. */
  isAdmin?(auth: RequestAuth): boolean;
  /** Where a person adds their own key in Perspicax. */
  keysUrl?(): string | undefined;
  xai: {
    listVoices(key: string): Promise<Voice[]>;
    synthesize(text: string, voice: string | undefined, key: string, options: SynthesizeOptions): Promise<Audio>;
    transcribe(audio: Uint8Array, mime: string, key: string, language?: string, keyterms?: readonly string[], options?: { format?: boolean }): Promise<{ text: string; language?: string }>;
    /** POST /v1/tts with raw PCM out, streamed as xAI produces it. */
    synthesizeStream?(text: string, voice: string | undefined, key: string, options: SynthesizeOptions, signal?: AbortSignal): Promise<{ body: ReadableStream<Uint8Array>; sampleRate: number }>;
    /** wss://api.x.ai/v1/tts: streaming text to speech for one call. */
    openSpeech?(key: string, options: { voice?: string; speed?: number; language?: string }, handlers: SpeechStreamHandlers): SpeechStream;
    /** wss://api.x.ai/v1/stt: streaming speech to text for one call. */
    openTranscription?(key: string, options: { language?: string; endpointingMs?: number; keyterms?: readonly string[]; format?: boolean }, handlers: TranscriptionHandlers): TranscriptionStream;
    /** Open a pooled connection to xAI's speech endpoint at the start of a
     * call, so the first sentence of the first answer skips the TLS handshake. */
    warm?(key: string): void;
  };
  /** OpenAI and ElevenLabs (2026-10-29): another voice, other ears. */
  openai?: VoiceProviderAdapter;
  elevenlabs?: VoiceProviderAdapter;
  fish?: VoiceProviderAdapter;
  system?: VoiceProviderAdapter;
  chatterbox?: VoiceProviderAdapter;
  /** The keys of OpenAI or ElevenLabs that may serve this person, in order
   * (their own voice key, their Perspicax key, the organization's or the
   * server's), each with its `provider`. Never a key to anyone but the
   * caller of the provider. */
  providerKeys?(provider: Exclude<VoiceTtsProvider, "xai">, speaker: VoiceSpeaker): Promise<VoiceKeyCandidate[]> | VoiceKeyCandidate[];
  /** The authenticated catalog transports for the speaker and the advertised model for each use. */
  mediaSourcesFor?(principalId: string | null, use: "speech" | "transcription", context?: DeviceAskContext, options?: MediaSourceOptions): Promise<MediaProviderSource[]>;
  /** The installed TTS choice for clients still using /api/tts/*. */
  legacyChoice?(speaker: VoiceSpeaker): { provider: VoiceTtsProvider; voice?: string };
  /** #5180: Act as, personal keys, and a paid-key confirmation for this person.
   * Absent: the voice key order is unchanged. */
  credentialPolicy?(speaker: VoiceSpeaker, threadId?: string): CredentialPolicy | Promise<CredentialPolicy>;
  /** #5180: one audit row for the decision. Never a key. */
  auditCredential?(decision: CredentialDecision, speaker: VoiceSpeaker, threadId?: string): void;
  /** The person's synced voice preference (`VOICE_MODE_STORAGE_KEY`): a client
   * that does not say which provider (the iPhone) gets the person's own
   * choice for this bot. */
  preference?(speaker: VoiceSpeaker): unknown;
  /** The upgraded socket of a WebSocket request (routes/desktop-viewer.ts
   * attach runs upgrades through the same authentication as HTTP). */
  upgrade?(req: IncomingMessage): { socket: Duplex; head: Buffer; release(): void } | undefined;
  utterances(text: string): string[];
  /** Words speech to text should expect on this call: names of the bot,
   * the person, the other bots, the thread's proper nouns
   * (server/voice/voice-keyterms.ts). Never a secret. */
  keyterms?(target: VoiceTarget, speaker: VoiceSpeaker): string[];
  recordUsage(usage: VoiceUsage): void;
  /** Throws the spend-limit refusal (409 `spend_cap`) when the limit is reached. */
  assertWithinBudget?(): void;
  /** A line for the server log (a call's speech falling back to POST). */
  log?(line: string): void;
  /** A timing note for the thread's Events lens (runtime.notice): how long
   * speech to text took, numbers only, never the words
   * (server/voice/voice-timing.ts). */
  notice?(threadId: string, message: string): void;
  realtime?: RealtimeVoiceMode<VoiceTarget, RequestAuth>;
  /** The thread is on a live call (server/voice/voice-call-session.ts): every
   * send to it while the call lasts is a call turn. */
  callSession?: {
    /** `heartbeat`: the page's "alive", which never reopens a call that ended */
    start(target: VoiceTarget, callId: string, language?: string, auth?: RequestAuth, heartbeat?: boolean): void;
    end(target: VoiceTarget, callId: string, auth?: RequestAuth): void;
    /** The page heard the first words of a call turn's answer: its audio
     * stages (numbers only) for the Events lens. */
    confirm?(target: VoiceTarget, callId: string, utteranceId: string): void;
    heard?(target: VoiceTarget, callId: string, audio: VoiceAudioTiming): void;
  };
  now?: () => number;
}
