// @vitest-environment happy-dom
// A selection inside the live reply used to vanish when that reply was
// replaced by the settled message: the two are different nodes, so the
// browser drops the range on unmount.
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";

import { StreamingPreview } from "@/state/store";
import { useKeptReplySelection } from "@/lib/kept-reply-selection";
import { ChatMarkdown } from "./ChatMarkdown";
import { LiveReply } from "./LiveReply";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPEN = "th_open";
const WORDS = "Reloaded mid reply.";
const WORD = "Reloaded";

let host: HTMLDivElement;
let root: Root;

function SettledReply({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useKeptReplySelection(ref, text);
  return createElement("div", { ref, "data-settled-reply": "" }, createElement(ChatMarkdown, { text }));
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.getSelection()?.removeAllRanges();
});

function scene(text: string, settled: string | null) {
  return createElement(
    StreamingPreview,
    { streaming: text ? { [OPEN]: text } : {} },
    createElement(
      "div",
      null,
      createElement(LiveReply, { threadId: OPEN, botId: "b1" }),
      settled ? createElement(SettledReply, { text: settled }) : null,
    ),
  );
}

function selectWord(scope: HTMLElement, word: string) {
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const value = node.textContent ?? "";
    const at = value.indexOf(word);
    if (at >= 0) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + word.length);
      const selection = document.getSelection();
      if (!selection) throw new Error("no selection");
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    node = walker.nextNode();
  }
  throw new Error(`missing ${word}`);
}

it("keeps a selection made in the live reply when that reply settles", () => {
  act(() => { root.render(scene(WORDS, null)); });
  const live = host.querySelector<HTMLElement>("[data-live-reply]");
  if (!live) throw new Error("missing live reply");
  selectWord(live, WORD);
  expect(document.getSelection()?.toString()).toBe(WORD);
  act(() => { root.render(scene("", WORDS)); });
  expect(host.querySelector("[data-live-reply]")).toBeNull();
  const settled = host.querySelector("[data-settled-reply]");
  expect(settled?.textContent).toContain(WORDS);
  const selection = document.getSelection();
  expect(selection?.toString()).toBe(WORD);
  expect(selection?.anchorNode?.isConnected).toBe(true);
  expect(settled?.contains(selection?.anchorNode ?? null)).toBe(true);
});
