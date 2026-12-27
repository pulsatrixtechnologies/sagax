// @ts-nocheck
import { pairedAsks } from "../approvals/today-rows.ts";
/** settleInputRequests (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createSettleInputRequests(getHost: () => Host): any {
function settleInputRequests(threadId: string, how: "answered" | "handled" | "expired" | "defaulted" | "skipped" = "answered", only?: string) {
  const host = getHost();

  let rows = host.openInputRequests.get(threadId);
  if (!rows) return;
  host.openInputRequests.delete(threadId);
  // #9796: a thread can hold several parked questions. `only` settles the
  // cards of that one; the others stay tracked, and open.
  if (only !== undefined) {
    const asks = (row) => host.store.activePath(row.threadId).find((m) => m.id === row.messageId)?.inputRequest?.question === only.trim();
    const kept = rows.filter((row) => !asks(row));
    if (kept.length) host.openInputRequests.set(threadId, kept);
    rows = rows.filter(asks);
  }
  const now = Date.now();
  const pairs = new Map();
  for (const row of rows) {
    const path = host.store.activePath(row.threadId);
    // Only the hand-off paired to this input request shares its answer.
    if (!pairs.has(row.threadId)) pairs.set(row.threadId, pairedAsks(path).cardOf);
    const candidate = pairs.get(row.threadId).get(row.messageId);
    const attention = candidate?.attention;
    if (attention && !attention.handledAt) host.store.patchMessage(row.threadId, candidate.id, {
      attention: { ...attention, handledAt: now, ...(how === "skipped" || how === "expired" || how === "handled" ? { closed: how } : {}) },
    });
    const message = path.find((candidate) => candidate.id === row.messageId);
    if (!message?.inputRequest || message.inputRequest.answered || message.inputRequest.expired) continue;
    // #3543: one the person marked handled reads settled, as answered
    const settled = how === "answered" || how === "handled" ? { answered: true, ...(how === "handled" ? { handled: true } : {}) } : { expired: true, ...(how === "defaulted" ? { defaulted: true } : how === "skipped" ? { skipped: true } : {}) };
    host.store.patchMessage(row.threadId, row.messageId, { inputRequest: { ...message.inputRequest, ...settled } });
  }

}
  return settleInputRequests;
}
