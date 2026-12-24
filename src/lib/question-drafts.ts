// #10167: what a person already chose on a question card stays theirs until
// the answer is in. It outlives the card leaving the screen (the pinned card
// drops it while a send is on its way and draws it again when the send fails)
// and a reload of the page. Kept in this tab only, forgotten once sent.

/** The answers so far and the step on screen; `failed` after a send that did
 * not go through, so the card that comes back says so. */
export interface QuestionDraft<Row> {
  drafts: Record<number, Row>;
  at: number;
  failed?: boolean;
}

const storageKey = (key: string) => `sagax.questionDraft.v1:${key}`;

export function readQuestionDraft<Row>(key: string | undefined): QuestionDraft<Row> | undefined {
  if (!key) return undefined;
  try {
    const kept = JSON.parse(globalThis.sessionStorage?.getItem(storageKey(key)) ?? "null") as Partial<QuestionDraft<Row>> | null;
    if (!kept || typeof kept.drafts !== "object" || !kept.drafts || !Number.isInteger(kept.at) || kept.at! < 0) return undefined;
    return { drafts: kept.drafts, at: kept.at!, ...(kept.failed === true ? { failed: true } : {}) };
  } catch {
    return undefined;
  }
}

export function keepQuestionDraft<Row>(key: string | undefined, draft: QuestionDraft<Row>): void {
  if (!key) return;
  try {
    globalThis.sessionStorage?.setItem(storageKey(key), JSON.stringify(draft));
  } catch {
    // no storage here: the card on screen still holds its own answers
  }
}

export function forgetQuestionDraft(key: string | undefined): void {
  if (!key) return;
  try {
    globalThis.sessionStorage?.removeItem(storageKey(key));
  } catch {
    // nothing was kept
  }
}
