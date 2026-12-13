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

/** A phrase the reader sees, even when Markdown splits it across text nodes. */
function selectPhrase(scope: HTMLElement, phrase: string): Range {
  const parts: Text[] = [];
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    parts.push(node as Text);
    node = walker.nextNode();
  }
  const full = parts.map((part) => part.textContent ?? "").join("");
  const at = full.indexOf(phrase);
  if (at < 0) throw new Error(`missing ${phrase}`);
  const endAt = at + phrase.length;
  let seen = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  for (const part of parts) {
    const chunk = part.textContent ?? "";
    const next = seen + chunk.length;
    if (!startNode && at < next) {
      startNode = part;
      startOffset = at - seen;
    }
    if (endAt <= next) {
      endNode = part;
      endOffset = endAt - seen;
      break;
    }
    seen = next;
  }
  if (!startNode || !endNode) throw new Error(`unplaced ${phrase}`);
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  const selection = document.getSelection();
  if (!selection) throw new Error("no selection");
  selection.removeAllRanges();
  selection.addRange(range);
  return range;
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

// A selection that starts in plain text and ends inside bold is the words
// on screen ("Read this"), not the source ("Read **this**"). The markers
// sit between those words, so searching the source misses the range. The
// settled reply has to get that range back, and the saved range then expires
// so a later reply cannot inherit it.
const MARKED = "Read **this** now";
const PHRASE = "Read this";

it("keeps a selection that crosses bold text when the reply settles", () => {
  act(() => { root.render(scene(MARKED, null)); });
  const live = host.querySelector<HTMLElement>("[data-live-reply]");
  if (!live) throw new Error("missing live reply");
  const bold = live.querySelector("strong");
  if (!bold) throw new Error("missing bold");
  const liveRange = selectPhrase(live, PHRASE);
  expect(liveRange.toString()).toBe(PHRASE);
  expect(bold.contains(liveRange.startContainer)).toBe(false);
  expect(liveRange.intersectsNode(bold)).toBe(true);
  act(() => { root.render(scene("", MARKED)); });
  expect(host.querySelector("[data-live-reply]")).toBeNull();
  const settled = host.querySelector<HTMLElement>("[data-settled-reply]");
  expect(settled?.textContent).toContain("Read this now");
  const selection = document.getSelection();
  expect(selection?.toString()).toBe(PHRASE);
  expect(selection?.anchorNode?.isConnected).toBe(true);
  expect(settled?.contains(selection?.anchorNode ?? null)).toBe(true);
  const settledBold = settled?.querySelector("strong");
  if (!settledBold || selection?.rangeCount !== 1) throw new Error("missing settled bold");
  const settledRange = selection.getRangeAt(0);
  expect(settledBold.contains(settledRange.startContainer)).toBe(false);
  expect(settledRange.intersectsNode(settledBold)).toBe(true);

  // The range was for that settlement only. A later reply that shows the
  // same words does not receive it.
  selection.removeAllRanges();
  act(() => { root.render(scene("", "Read this later")); });
  expect(document.getSelection()?.toString() ?? "").toBe("");
  expect(document.getSelection()?.rangeCount ?? 0).toBe(0);
});
