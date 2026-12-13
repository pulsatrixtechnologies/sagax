import { useLayoutEffect, useState, type RefObject } from "react";
import type { VoiceNoteWord } from "@/lib/voice-note";

// A recorded note already has its transcript in the message. Highlight it
// in place. Other players keep their own seekable transcript.
export function useVoiceNoteHighlight(
  audio: RefObject<HTMLAudioElement | null>,
  words: readonly VoiceNoteWord[] | undefined,
  index: number,
) {
  const [inline, setInline] = useState(false);
  useLayoutEffect(() => {
    const source = audio.current?.closest("[data-mid]")?.querySelector("[data-citation-source]");
    const available = !!source && words?.[0]?.back !== undefined && typeof Highlight !== "undefined" && !!CSS.highlights;
    setInline(available);
    const word = words?.[index];
    if (!available || !word || word.back === undefined) return;
    const start = (source.textContent?.length ?? 0) - word.back;
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      const at = start - offset;
      if (at >= 0 && text.startsWith(word.text, at)) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + word.text.length);
        const mark = new Highlight(range);
        CSS.highlights.set("voice-note-word", mark);
        return () => {
          if (CSS.highlights.get("voice-note-word") === mark) CSS.highlights.delete("voice-note-word");
        };
      }
      offset += text.length;
    }
  }, [audio, words, index]);
  return inline;
}
