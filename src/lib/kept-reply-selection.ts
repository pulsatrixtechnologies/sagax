// The live reply and the settled message are different nodes. A selection
// inside the live reply is dropped when that node unmounts. The render that
// clears the live text still has the old nodes, so it records character
// offsets; the settled bubble puts the same range back before paint.
import { useLayoutEffect, type RefObject } from "react";

type KeptSelection = { start: number; end: number; slice: string };

let kept: KeptSelection | null = null;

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
export function noteReplySelection(root: HTMLElement | null): void {
  if (!root) return;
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
  kept = { start: from, end: to, slice };
}

function placeRange(root: HTMLElement, start: number, end: number): boolean {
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
  return selection.toString() === kept?.slice;
}

function restoreKeptSelection(root: HTMLElement, text: string): void {
  const saved = kept;
  if (!saved) return;
  if (!text.includes(saved.slice)) return;
  const rendered = root.textContent ?? "";
  if (!rendered.includes(saved.slice)) return;
  if (placeRange(root, saved.start, saved.end)) {
    kept = null;
    return;
  }
  const at = rendered.indexOf(saved.slice);
  if (at < 0) return;
  if (placeRange(root, at, at + saved.slice.length)) kept = null;
}

/** Put a selection recorded from the live reply back onto this settled text.
 * Another message that does not contain the selected words leaves it for the
 * reply that does. */
export function useKeptReplySelection(rootRef: RefObject<HTMLElement | null>, text: string): void {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !text) return;
    restoreKeptSelection(root, text);
  }, [rootRef, text]);
}
