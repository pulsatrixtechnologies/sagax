/** Word boundaries in seconds, relative to the start of the source audio. */
export interface VoiceNoteWord {
  text: string;
  start: number;
  end: number;
}

export function transcriptWords(input: unknown): { words?: VoiceNoteWord[] } {
  if (!Array.isArray(input)) return {};
  const words: VoiceNoteWord[] = [];
  for (const item of input) {
    const text = item?.text ?? item?.word;
    const start = item?.start;
    const end = item?.end;
    if (typeof text !== "string" || !text.trim() || !Number.isFinite(start) ||
        !Number.isFinite(end) || start < 0 || end <= start) continue;
    words.push({ text: text.trim(), start, end });
  }
  return words.length ? { words } : {};
}
