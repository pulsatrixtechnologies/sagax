import type { RuntimeEvent } from "../../shared/runtime-events.ts";
import { reportBackgroundError } from "../background-error.ts";
import { isLocalModelId } from "../drivers/local-inject.ts";
import type { LimitCandidate, LimitDispatch } from "./limit-failover.ts";

export function remoteLimitCandidates(catalog: readonly LimitCandidate[]): LimitCandidate[] {
  return catalog.flatMap((candidate) => {
    if (candidate.local) return [];
    const models = candidate.models.filter((model) => !candidate.localModels?.includes(model) && !isLocalModelId(model));
    if (!models.length) return [];
    return [{ ...candidate, models, defaultModel: models.includes(candidate.defaultModel ?? "") ? candidate.defaultModel : undefined }];
  });
}

/** The original peer turn can be replayed only before it does work. Keep its
 * resend result by turn ID while the chat and the peer's waiter consume it. */
export function createPeerLimitResends(dispatches: ReadonlyMap<string, LimitDispatch>) {
  const pending = new Map<string, { turnId: string; sent: Promise<boolean> }>();
  return {
    observe(event: RuntimeEvent) {
      const dispatch = dispatches.get(event.threadId);
      if (!dispatch?.peerRetry || !event.turnId || event.synthetic) return;
      if (event.type === "turn.started" && !dispatch.peerTurnId) dispatch.peerTurnId = event.turnId;
      if (event.turnId !== dispatch.peerTurnId) return;
      if (event.type === "request.opened" || event.type === "cap.exhausted" || event.type === "steer.received"
        || (event.type === "content.delta" && event.streamKind === "assistant_text" && event.delta.trim())
        || ((event.type === "item.started" || event.type === "item.updated" || event.type === "item.completed") && event.itemType === "tool")
        || (event.type === "item.completed" && (event.itemType === "assistant_text" || event.itemType === "assistant_image"))) {
        dispatch.peerRetry = undefined;
      }
    },
    get(threadId: string, turnId: string) {
      const retry = pending.get(threadId);
      return retry?.turnId === turnId ? retry.sent : undefined;
    },
    track(threadId: string, turnId: string, attempt: Promise<boolean>) {
      const sent = attempt.catch((failure) => {
        reportBackgroundError(failure);
        return false;
      });
      const retry = { turnId, sent };
      pending.set(threadId, retry);
      return sent.finally(() => { if (pending.get(threadId) === retry) pending.delete(threadId); });
    },
  };
}
