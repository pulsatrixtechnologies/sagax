// What goes back out when the server answers again (#6615): the pure rule
// beside the failed-send queue. It reads the person's queue from storage,
// keeps only sends this session has not taken yet, and marks the ones it
// hands over so a second return sends nothing. It writes nothing itself:
// sending and removing the queued copy are the caller's job.
import type { FailedComposerSend } from "./drafts.js";
import { loadFailedSends } from "./failed-send-storage.js";

export type SendToResend = { draftId: string; send: FailedComposerSend };
type Store = Pick<Storage, "getItem" | "setItem">;

/**
 * The sends of `personKey`'s queue to resend when the server returns, for
 * the person signed in on this page now (`signedInKey`): each send this
 * session has not claimed yet (`claimed`), in conversation then queued
 * order; every send returned is added to `claimed`. An empty or a different
 * `signedInKey` (another person signed in on the same page) gets nothing and
 * nothing is marked. Never throws: a storage that throws yields an empty
 * list.
 */
export function claimSendsToResend(
  store: Store,
  personKey: string,
  signedInKey: string,
  claimed: Set<string>,
): SendToResend[] {
  if (!signedInKey || signedInKey !== personKey) return [];
  try {
    const byDraft = loadFailedSends(store, personKey);
    const result: SendToResend[] = [];
    for (const [draftId, sends] of Object.entries(byDraft)) {
      for (const send of sends) {
        if (claimed.has(send.id)) continue;
        claimed.add(send.id);
        result.push({ draftId, send });
      }
    }
    return result;
  } catch {
    return [];
  }
}