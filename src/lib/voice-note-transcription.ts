import { transcribeVoiceClip } from "./voice-mode/api";
import { TARGET_RATE } from "./voice-mode/audio";
import { transcriptionClips, transcriptionChunkSamples, type VoiceNoteWord } from "./voice-note";

export async function transcribeRecording(samples: Int16Array, botId: string, threadId?: string) {
  const parts: string[] = [];
  const words: (VoiceNoteWord & { offset: number })[] = [];
  let length = 0;
  const stride = transcriptionChunkSamples() / TARGET_RATE;
  for (const [index, clip] of transcriptionClips(samples).entries()) {
    const audio = new Blob([clip.buffer as ArrayBuffer], { type: "audio/wav" });
    const heard = await transcribeVoiceClip(botId, audio, "auto", threadId);
    if (!heard.text.trim()) continue;
    const part = heard.text.trim();
    if (parts.length) length++;
    parts.push(part);
    let cursor = 0;
    for (const { text, start, end } of heard.words ?? []) {
      // Resolve within this clip, before appending possibly untimed clips.
      const at = part.indexOf(text, cursor);
      if (at < 0) continue;
      words.push({ text, start: start + index * stride, end: end + index * stride, offset: length + at });
      cursor = at + text.length;
    }
    length += part.length;
  }
  return { text: parts.join(" "), words: words.map(({ offset, ...word }) => ({ ...word, back: length - offset })) };
}
