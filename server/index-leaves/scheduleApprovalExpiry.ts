// @ts-nocheck
/** scheduleApprovalExpiry (#1388). Pure move from server/index.ts. */
import { APPROVAL_EXPIRED } from "../../shared/refused-call-notes.ts";
import { liveCardKind } from "../../shared/live-approval.ts";
import { noteApprovalExpired } from "../insights/interaction-events.ts";
export type Host = Record<string, any>;

export function createScheduleApprovalExpiry(getHost: () => Host): any {
function scheduleApprovalExpiry(   target: { threadId: string; requestId: string; messageId: string; instanceId: string; botId: string; botName: string },   ms: number, ) {
  const host = getHost();
  const { DATA_DIR, appendDecision } = host;

  const timer = setTimeout(() => {
    const { threadId, requestId, messageId } = target;
    const open = () => {
      const card = host.store.messagesFor(threadId).find((m) => m.id === messageId)?.card;
      return card && card.requestId === requestId && !card.answered && !card.dismissed && !card.expired ? card : undefined;
    };
    const card = open();
    if (!card) return;
    // The product event counts the card's kind from its enumeration (never
    // its content) before the card is marked expired (server/insights).
    const expiredCardKind = liveCardKind(card) ?? "question";
    void (async () => {
      const instance = host.runningTurnEngines.get(threadId) ?? host.registry.get(target.instanceId);
      try {
        await instance?.adapter.respondToRequest(threadId, requestId, { behavior: "deny", message: APPROVAL_EXPIRED });
      } catch { /* the request is gone either way: nothing ran */ }
      const settled = host.store.messagesFor(threadId).find((m) => m.id === messageId)?.card;
      if (settled && !settled.expired && (!settled.answered || settled.answered === "deny")) {
        host.store.patchMessage(threadId, messageId, { card: { ...settled, expired: true, options: [] } });
        void noteApprovalExpired({ botId: target.botId, kind: expiredCardKind });
      }
      host.askMessageByRequest.delete(`${threadId}:${requestId}`);
      host.pendingCommandRules.delete(`${threadId}:${requestId}`);
      host.withdrawApprovalNotice(threadId, requestId, "expired");
      appendDecision(DATA_DIR, {
        threadId, requestId, botId: target.botId, botName: target.botName,
        tool: card.tool, summary: card.subtitle, decision: "auto-denied", source: "expired"
      });
    })().catch(() => console.error("[approval] Could not expire an unanswered approval."));
  }, ms);
  timer.unref?.();

}
  return scheduleApprovalExpiry;
}
