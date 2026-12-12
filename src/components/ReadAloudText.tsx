import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { matchReadWords, type ReadPosition } from "@/lib/tts/read-aloud-timing";
import type { ReadAloudPlayback } from "@/lib/tts/read-aloud-playback";
import { ReadAloudMarkdown } from "./read-aloud-markdown";

const WORD = "[data-read-aloud-word]";
const LINK = "a, button, [role=button]:not([data-read-aloud-word]), [role=link]";
const BLOCK = "p, li, td, th, blockquote, h1, h2, h3, h4, h5, h6";
const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });

function wordsIn(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>(WORD));
}

function readingSentences(words: HTMLElement[]): HTMLElement[][] {
  const byBlock = new Map<Element | null, Array<{ word: HTMLElement; part: HTMLElement }>>();
  for (const word of words) {
    const block = word.closest(BLOCK);
    const entries = byBlock.get(block) ?? [];
    entries.push({ word, part: word.parentElement! });
    byBlock.set(block, entries);
  }
  const sentences = new Map<HTMLElement, HTMLElement[]>();
  for (const entries of byBlock.values()) {
    const source = entries.map(({ part }) => part.textContent).join("");
    const segments = Array.from(sentenceSegmenter.segment(source));
    const groups = segments.map(() => [] as HTMLElement[]);
    let offset = 0;
    let index = 0;
    for (const { word, part } of entries) {
      if (segments[index + 1] && offset >= segments[index + 1]!.index) index++;
      groups[index]?.push(part);
      sentences.set(word, groups[index] ?? []);
      offset += part.textContent?.length ?? 0;
    }
  }
  return words.map((word) => sentences.get(word) ?? []);
}

function prepareWords(root: HTMLElement, reader: ReadAloudPlayback) {
  const words = wordsIn(root);
  const sentences = readingSentences(words);
  const matches = matchReadWords(reader.words, words.map((word) => word.textContent ?? ""));
  let current: HTMLElement | undefined;
  let sentence: HTMLElement[] | undefined;
  let tabStop: HTMLElement | undefined = words.find((word) => word === document.activeElement);

  for (const word of words) {
    if (word.closest(LINK)) continue;
    word.setAttribute("role", "button");
    word.tabIndex = word === tabStop ? 0 : -1;
  }
  function paint() {
    const index = matches[reader.getSnapshot().word] ?? -1;
    const next = words[index];
    if (current !== next) {
      current?.removeAttribute("aria-current");
      current = next;
      current?.setAttribute("aria-current", "true");
    }
    const nextSentence = sentences[index];
    if (sentence !== nextSentence) {
      sentence?.forEach((part) => part.removeAttribute("data-reading-sentence"));
      sentence = nextSentence;
      sentence?.forEach((part) => part.setAttribute("data-reading-sentence", ""));
    }
    if (root.contains(document.activeElement) && document.activeElement?.matches(WORD)) return;
    const nextTabStop = next && !next.closest(LINK) ? next : words.find((word) => !word.closest(LINK));
    if (tabStop !== nextTabStop) {
      if (tabStop) tabStop.tabIndex = -1;
      if (nextTabStop) nextTabStop.tabIndex = 0;
      tabStop = nextTabStop;
    }
  }
  paint();
  const unsubscribe = reader.subscribe(paint);
  return () => {
    unsubscribe();
    sentence?.forEach((part) => part.removeAttribute("data-reading-sentence"));
    current?.removeAttribute("aria-current");
    for (const word of words) {
      word.removeAttribute("role");
      word.removeAttribute("tabindex");
    }
  };
}

function focusWord(event: KeyboardEvent<HTMLDivElement>, word: HTMLElement) {
  const words = wordsIn(event.currentTarget).filter((element) => !element.closest(LINK));
  const index = words.indexOf(word);
  const step = (event.key === "ArrowLeft") === (getComputedStyle(word).direction === "rtl") ? 1 : -1;
  const target = words[event.key === "Home" ? 0 : event.key === "End" ? words.length - 1 : index + step];
  if (!target) return;
  for (const element of words) element.tabIndex = element === target ? 0 : -1;
  target.focus();
}

export function ReadAloudText({ enabled, reader, onRead, children }: {
  enabled: boolean;
  reader?: ReadAloudPlayback;
  onRead: (from: ReadPosition) => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const match = useRef<{ reader: ReadAloudPlayback; visible: HTMLElement[]; indexes: number[] } | null>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || !reader) return;
    let reset = prepareWords(node, reader);
    const observer = new MutationObserver(() => {
      reset();
      match.current = null;
      reset = prepareWords(node, reader);
    });
    observer.observe(node, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      reset();
      match.current = null;
      if (node.contains(document.activeElement) && document.activeElement?.matches(WORD)) {
        node.closest("[data-read-aloud-row]")?.querySelector<HTMLElement>("[data-read-aloud-trigger]")?.focus();
      }
    };
  }, [reader, enabled]);

  // A ready reader is kept out of the tree: every message is plain text
  // until its own line is read or a word is clicked, which starts the reading.
  if (!enabled && !reader) return children;

  const seek = (word: HTMLElement) => {
    const node = root.current;
    if (!node) return;
    const visible = wordsIn(node);
    const index = visible.indexOf(word);
    if (index < 0) return;
    if (reader) {
      if (match.current?.reader !== reader) match.current = {
        reader, visible, indexes: matchReadWords(reader.words, visible.map((element) => element.textContent ?? "")),
      };
      const exact = match.current.indexes.indexOf(match.current.visible.indexOf(word));
      const next = match.current.indexes.findIndex((position) => position >= index);
      reader.seekWord(exact >= 0 ? exact : next >= 0 ? next : reader.words.length - 1);
    } else onRead({ words: visible.map((element) => element.textContent ?? ""), index });
  };
  const clickWord = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(WORD) : null;
    if (target && !target.closest(LINK) && !window.getSelection()?.toString()) seek(target);
  };
  const keyWord = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(WORD) : null;
    if (!reader || !target || target.closest(LINK)) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      seek(target);
    } else if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      focusWord(event, target);
    }
  };

  return (
    <ReadAloudMarkdown.Provider value>
      <div ref={root} className="read-aloud-text" onClick={clickWord} onKeyDown={keyWord}>{children}</div>
    </ReadAloudMarkdown.Provider>
  );
}
