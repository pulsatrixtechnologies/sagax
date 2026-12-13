import { useLayoutEffect, useRef } from "react";

type KeptSelection = { start: number; end: number; slice: string };

// Only the message frame knows which reply replaces the live node. Bind
// the first such frame to that node, even if several arrive in one batch.
const replacements = new WeakMap<Element, string>();

export function settleReplySelection(threadId: string, messageId: string): void {
  if (typeof document === "undefined") return;
  const anchor = document.getSelection()?.anchorNode;
  const live = (anchor?.nodeType === 1 ? anchor as Element : anchor?.parentElement)?.closest("[data-live-reply]");
  if (live?.getAttribute("data-live-thread") === threadId && !replacements.has(live)) {
    replacements.set(live, messageId);
  }
}

function pointOffset(root: HTMLElement, node: Node, offset: number): number | null {
  try {
    const range = document.createRange();
    range.setStart(root, 0);
    range.setEnd(node, offset);
    return range.toString().length;
  } catch {
    return null;
  }
}

/** Record a selection that still sits inside the live reply. A selection
 * elsewhere, or a caret, is left alone. */
function readSelection(root: HTMLElement): KeptSelection | undefined {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
  const start = pointOffset(root, range.startContainer, range.startOffset);
  const end = pointOffset(root, range.endContainer, range.endOffset);
  if (start === null || end === null || start === end) return;
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  const slice = range.toString();
  if (!slice) return;
  return { start: from, end: to, slice };
}

function placeRange(root: HTMLElement, start: number, end: number, slice: string): boolean {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  let current = walker.nextNode();
  while (current) {
    const chunk = current.textContent ?? "";
    const next = seen + chunk.length;
    if (!startNode && start < next) {
      startNode = current as Text;
      startOffset = Math.min(chunk.length, start - seen);
    }
    if (end <= next) {
      endNode = current as Text;
      endOffset = Math.min(chunk.length, end - seen);
      break;
    }
    seen = next;
    current = walker.nextNode();
  }
  if (!startNode || !endNode) return false;
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  const selection = document.getSelection();
  if (!selection) return false;
  selection.removeAllRanges();
  selection.addRange(range);
  return selection.toString() === slice;
}

function restoreKeptSelection(root: HTMLElement, saved: KeptSelection): void {
  // Markdown markers can split the selected words in the source.
  const rendered = root.textContent ?? "";
  const at = rendered.indexOf(saved.slice);
  if (at < 0) return;
  const start = rendered.slice(saved.start, saved.end) === saved.slice ? saved.start : at;
  if (!placeRange(root, start, start + saved.slice.length, saved.slice)) {
    document.getSelection()?.removeAllRanges();
  }
}

// Read the old DOM before React removes it. The range lives only in this
// render's layout effect, even if the replacement is absent or reworded.
export function useReplySelection(threadId: string | null | undefined, streaming: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const live = !streaming && threadId && ref.current?.dataset?.liveThread === threadId ? ref.current : null;
  const messageId = live && replacements.get(live);
  const parent = live?.parentElement;
  const saved = live && messageId && readSelection(live);
  useLayoutEffect(() => {
    if (live) replacements.delete(live);
    if (!saved || !parent) return;
    for (const reply of parent.querySelectorAll<HTMLElement>("[data-citation-source]")) {
      if (reply.dataset.citationThread === threadId && reply.dataset.citationSource === messageId) {
        restoreKeptSelection(reply, saved);
        break;
      }
    }
  }, [live, parent, saved, threadId, messageId]);
  return ref;
}
