// #10167: what a person already chose on a question card stays theirs until
// the answer is in. It outlives the card leaving the screen (the pinned card
// drops it while a send is on its way and draws it again when the send fails)
// and a reload of the page. Kept in this tab only, forgotten once the request
// closes by any path (sent, skipped, answered elsewhere, expired) and when the
// sign-in ends or the person signs out.

/** The answers so far and the step on screen; `failed` after a send that did
 * not go through, so the card that comes back says so; `refused`, the
 * server's own sentence when it would not take the answer. */
export interface QuestionDraft<Row> {
  drafts: Record<number, Row>;
  at: number;
  failed?: boolean;
  refused?: string;
}

const PREFIX = "sagax.questionDraft.v1:";
const storageKey = (key: string) => `${PREFIX}${key}`;

export function readQuestionDraft<Row>(key: string | undefined): QuestionDraft<Row> | undefined {
  if (!key) return undefined;
  try {
    const kept = JSON.parse(globalThis.sessionStorage?.getItem(storageKey(key)) ?? "null") as Partial<QuestionDraft<Row>> | null;
    if (!kept || typeof kept.drafts !== "object" || !kept.drafts || !Number.isInteger(kept.at) || kept.at! < 0) return undefined;
    return { drafts: kept.drafts, at: kept.at!, ...(kept.failed === true ? { failed: true } : {}), ...(kept.failed === true && typeof kept.refused === "string" && kept.refused ? { refused: kept.refused } : {}) };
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

/** A card that no longer takes an answer keeps no draft. */
export function forgetClosedQuestionDraft(
  threadId: string,
  card: { requestId?: string; answered?: unknown; skipped?: boolean; expired?: boolean; dismissed?: boolean } | undefined,
): void {
  if (card?.requestId && (card.answered || card.skipped || card.expired || card.dismissed)) forgetQuestionDraft(`${threadId}:${card.requestId}`);
}

/** Sign-out: nothing a person typed stays in the tab. */
export function forgetAllQuestionDrafts(): void {
  try {
    const storage = globalThis.sessionStorage;
    for (let index = (storage?.length ?? 0) - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key?.startsWith(PREFIX)) storage.removeItem(key);
    }
  } catch {
    // nothing was kept
  }
}
