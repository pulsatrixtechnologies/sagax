// How a call on a chosen speech source speaks. The page
// (src/components/voice-mode/useLiveCallEngineSession.ts) and the parity
// bench (scripts/voice-parity-bench.ts) both wire the call through here, so
// the bench times what the page runs.
import { streamVoiceModeSpeech } from "./api";
import type { VoiceCallOptions } from "./call";
import { SpeechSocket, type SpeechSocketOptions } from "./speech-stream";

export interface LocalCallVoice extends Pick<SpeechSocketOptions, "botId" | "threadId" | "voice" | "socket"> {
  /** the call's "Streaming voice" setting */
  streamingVoice: boolean;
  /** one sentence over POST /voice/stream (default: the page's own request) */
  post?: typeof streamVoiceModeSpeech;
}

/** The voice of a local call: every request stays on the call's own source
 * (`localCall`). With "Streaming voice" the answer is one utterance on the
 * call's speech socket, begun on its first words and grown as the bot
 * writes it; one request a sentence speaks when the setting is off, when
 * the socket gives up, and for the call's own short lines. */
export function localCallVoice(options: LocalCallVoice): Pick<VoiceCallOptions, "localSpeech" | "speech" | "speechSocket"> {
  const speech: typeof streamVoiceModeSpeech = options.post
    ?? ((id, text, settings, thread, signal) => streamVoiceModeSpeech(id, text, settings, thread, signal, undefined, undefined, true));
  return {
    localSpeech: true,
    speech,
    speechSocket: options.streamingVoice
      ? new SpeechSocket({ botId: options.botId, threadId: options.threadId, voice: options.voice, post: speech, ...(options.socket ? { socket: options.socket } : {}) })
      : null,
  };
}
