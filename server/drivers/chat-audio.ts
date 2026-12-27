// The structured audio part a model that listens receives: the recording
// itself, with its tone and background sounds, not only a transcript. A
// model whose row does not say it listens never gets one of these parts.
import { readStoredAttachment, storedAttachmentSize } from "../attachments/attachment-reader.ts";
import type { TurnAudioInput } from "../turn-audio-types.ts";

export interface ChatAudioPart { type: "input_audio"; input_audio: { data: string; format: string } }

/** The provider's name for each kind of recording, from the stored MIME. */
const FORMAT_BY_MIME: Readonly<Record<TurnAudioInput["mime"], string>> = {
  "audio/mpeg": "mp3",
  "audio/mp4": "mp4",
  "audio/aac": "aac",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/flac": "flac",
};

export const CHAT_AUDIO_MAX_BYTES = 25 * 1024 * 1024;

export function chatAudio(audio: TurnAudioInput): ChatAudioPart {
  if (storedAttachmentSize(audio.path) > CHAT_AUDIO_MAX_BYTES) throw new Error("Audio exceeds 25 MB");
  const data = readStoredAttachment(audio.path).toString("base64");
  return { type: "input_audio", input_audio: { data, format: FORMAT_BY_MIME[audio.mime] } };
}

/** A message's content with its recordings beside the words. `audios` is left
 * out for a model that does not listen: it keeps the text, tag and transcript. */
export function withRecordings<Part>(content: string | Part[], audios: readonly TurnAudioInput[] | undefined) {
  if (!audios?.length) return content;
  const words = Array.isArray(content) ? content : [{ type: "text" as const, text: content }];
  return [...words, ...audios.map(chatAudio)];
}
