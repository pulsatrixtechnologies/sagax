import { transcriptWords, type VoiceNoteWord as TimedWord } from "../../shared/voice-note-words.ts";

/** The optional character offset is measured from the end of the message. */
export type VoiceNoteWord = TimedWord & { back?: number };

// Only numeric ranges travel on the file tag. Anchor them at the end of the
// message so a draft before the memo cannot take a repeated word's timing.
export function timingAttribute(text: string, input?: readonly VoiceNoteWord[]): string {
  if (!input?.length) return "";
  const ranges: number[][] = [];
  let cursor = text.length;
  for (const item of [...input].reverse()) {
    const word = transcriptWords([item]).words?.[0];
    if (!word) continue;
    const before = cursor - word.text.length;
    if (before < 0) break;
    const at = item.back === undefined ? text.lastIndexOf(word.text, before) : text.length - item.back;
    if (!Number.isSafeInteger(at) || at < 0 || at > before || !text.startsWith(word.text, at)) continue;
    ranges.push([text.length - at, word.text.length, word.start, word.end]);
    cursor = at;
  }
  return ranges.length ? ' timings="' + JSON.stringify(ranges.reverse()) + '"' : "";
}

export function readTimings(text: string, encoded?: string) {
  if (!encoded) return {};
  try {
    const rows: unknown = JSON.parse(encoded);
    if (!Array.isArray(rows)) return {};
    const display = text.trimEnd();
    const words: VoiceNoteWord[] = [];
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const [back, length, start, end] = row;
      if (!Number.isSafeInteger(back) || !Number.isSafeInteger(length) ||
          back > display.length || length <= 0 || length > back) continue;
      const at = display.length - back;
      const word = transcriptWords([{ text: display.slice(at, at + length), start, end }]).words?.[0];
      if (word) words.push({ ...word, back });
    }
    return words.length ? { words } : {};
  } catch {
    return {};
  }
}
