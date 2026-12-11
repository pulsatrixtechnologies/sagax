/** One composer send fills the question card's "Something else" answer.
 * Two cards can be mounted (the transcript and the pinned card). The click
 * that moves the caret arms a token; only that token's unmount clears it,
 * and the next send consumes it once. A single question is not armed: the
 * composer already answers it (pinnedQuestionAnswer). */

type Apply = (text: string) => void;

let current: { id: number; apply: Apply } | null = null;
let seq = 0;

export function setQuestionOtherTaker(apply: Apply): number {
  const id = ++seq;
  current = { id, apply };
  return id;
}

export function clearQuestionOtherTaker(id: number): void {
  if (id !== 0 && current?.id === id) current = null;
}

/** True when a waiting multi-question "Something else" took the text. */
export function takeQuestionOtherText(text: string): boolean {
  const taker = current;
  const typed = text.trim();
  if (!taker || !typed) return false;
  current = null;
  taker.apply(typed);
  return true;
}
