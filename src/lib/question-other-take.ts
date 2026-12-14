import type { PinnedItem } from "./pending-question";

type Capture = { threadId: string; requestId: string; apply: (text: string) => void };

// A transcript and its pinned copy can share an editor. Only the card that
// armed it may cancel it, and another pane has its own independent editor.
const captures = new WeakMap<HTMLTextAreaElement, Capture>();

export function setQuestionOtherTaker(input: HTMLTextAreaElement, capture: Capture): () => void {
  captures.set(input, capture);
  return () => {
    if (captures.get(input) === capture) captures.delete(input);
  };
}

export function takeQuestionOtherText(
  input: HTMLTextAreaElement | null,
  threadId: string,
  pinned: PinnedItem | undefined,
  text: string,
): boolean {
  if (!input) return false;
  const capture = captures.get(input);
  if (!capture) return false;
  // A pinned question can belong to an earlier topic. An inline card
  // without a pin may answer only in the current thread.
  if (capture.threadId !== (pinned?.threadId ?? threadId)
    || (pinned && (pinned.kind !== "question" || pinned.message.card?.requestId !== capture.requestId))) {
    captures.delete(input);
    return false;
  }
  const typed = text.trim();
  if (!typed) return false;
  captures.delete(input);
  capture.apply(typed);
  return true;
}
