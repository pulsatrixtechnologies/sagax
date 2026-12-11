import { createContext, useContext } from "react";
import { rehypeReadingWords } from "@/lib/tts/rehype-reading-words";

export const ReadAloudMarkdown = createContext(false);

export function useReadingWords() {
  return useContext(ReadAloudMarkdown) ? [rehypeReadingWords] : [];
}
