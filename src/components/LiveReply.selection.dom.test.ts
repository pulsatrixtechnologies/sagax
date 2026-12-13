// @vitest-environment happy-dom
// A selection inside the live reply used to vanish when that reply was
// replaced by the settled message: the two are different nodes, so the
// browser drops the range on unmount.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";

import { StreamingPreview } from "@/state/store";
import { foldLiveFrame } from "@/state/store/fold-live-frame";
import { initialState } from "@/state/store/model";
import type { ServerFrame } from "../../shared/wire";
import { ChatMarkdown } from "./ChatMarkdown";
import { LiveReply } from "./LiveReply";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPEN = "th_open";
const WORDS = "Reloaded mid reply.";
const WORD = "Reloaded";

let host: HTMLDivElement;
let root: Root;

// Exercise the actual message frame so the test cannot restore by words alone.
function settle(text: string, threadId = OPEN, id = "answer") {
  foldLiveFrame({
    kind: "message", threadId, message: { id, role: "bot", kind: "text", text, at: 1 },
  } as ServerFrame, {
    rawDispatch: () => {}, dispatch: () => {}, stateRef: { current: initialState },
    clearStream: () => {}, flushDeltas: () => {}, deltaBuffer: { push: () => {} },
    withTaskWrites: (bot) => bot, botPatchQueue: { overlayFor: () => ({}), cancel: () => {} },
    showThreadsRef: { current: false }, refreshInstancesPeripheral: () => {},
  });
}

function settledReply(text: string, threadId = OPEN, id = "answer") {
  return createElement("div", {
    "data-settled-reply": "", "data-citation-thread": threadId, "data-citation-source": id,
  }, createElement(ChatMarkdown, { text }));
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

function scene(text: string, settled: string | null, id = "answer") {
  return createElement(
    StreamingPreview,
    { streaming: text ? { [OPEN]: text } : {} },
    createElement(
      "div",
      null,
      createElement(LiveReply, { threadId: OPEN, botId: "b1" }),
      settled ? settledReply(settled, OPEN, id) : null,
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
  act(() => { settle(WORDS); root.render(scene("", WORDS)); });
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
  act(() => { settle(MARKED); root.render(scene("", MARKED)); });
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
  act(() => { root.render(scene("", "Read this later", "later")); });
  expect(document.getSelection()?.toString() ?? "").toBe("");
  expect(document.getSelection()?.rangeCount ?? 0).toBe(0);
});

// The final wording can omit the selected phrase. A later message or a
// revision of the original must never revive that abandoned selection.
it("expires a selection even when the final wording omits it", () => {
  act(() => { root.render(scene(MARKED, null)); });
  selectPhrase(host.querySelector<HTMLElement>("[data-live-reply]")!, PHRASE);
  act(() => { settle("Final wording"); root.render(scene("", "Final wording")); });
  document.getSelection()?.removeAllRanges();
  act(() => { root.render(scene("", "Read this later", "later")); });
  expect(document.getSelection()?.rangeCount).toBe(0);
});


// A batch can mount multiple bubbles containing the same phrase before paint.
it("restores only in the originating thread and the first settling reply", () => {
  act(() => { root.render(scene(MARKED, null)); });
  selectPhrase(host.querySelector<HTMLElement>("[data-live-reply]")!, PHRASE);
  act(() => {
    settle(MARKED, "other");
    settle(MARKED);
    settle(MARKED, OPEN, "later");
    root.render(createElement(StreamingPreview, { streaming: {} }, createElement(
      "div", null, createElement(LiveReply, { threadId: OPEN, botId: "b1" }),
      settledReply(MARKED, "other"), settledReply(MARKED, OPEN, "later"), settledReply(MARKED),
    )));
  });
  const selection = document.getSelection();
  expect(selection?.toString()).toBe(PHRASE);
  expect(host.querySelector('[data-citation-thread="th_open"][data-citation-source="answer"]')
    ?.contains(selection?.anchorNode ?? null)).toBe(true);
});
