// [D-20261211-016] The viewer's bots whose engine access is refused, as the
// server serves them with the Inbox's count and list (GET /api/approvals,
// `lostAccess`): the Inbox says each once, as a notice
// (src/components/approvals/InboxNotices.tsx). One list, published by the
// Inbox's own reads (src/lib/approvals-inbox.ts): no request of its own.
import { useSyncExternalStore } from "react";
import type { InboxLostAccess } from "../../shared/approvals-inbox";

const CAUSES: ReadonlySet<string> = new Set<InboxLostAccess["cause"]>(["signed_out", "plan_access", "key_refused"]);

let rows: readonly InboxLostAccess[] = [];
let signature = "[]";
const listeners = new Set<() => void>();

/** What the server just served (absent: none). Readers wake only on a change. */
export function publishLostEngineAccess(served: readonly InboxLostAccess[] | undefined): void {
  const next = (Array.isArray(served) ? served : []).filter((row) => row && typeof row.botId === "string" && CAUSES.has(row.cause)
    && typeof row.engine === "string" && typeof row.instanceId === "string" && typeof row.at === "number");
  const nextSignature = JSON.stringify(next.map((row) => [row.botId, row.cause, row.instanceId, row.engine, row.botName ?? "", row.at]));
  if (nextSignature === signature) return;
  signature = nextSignature;
  rows = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const read = () => rows;

export function useLostEngineAccess(): readonly InboxLostAccess[] {
  return useSyncExternalStore(subscribe, read, read);
}

/** The notice's id: one per bot, cause and stretch (a closed one stays closed
 * for that stretch; the same access lost again later is a new notice). */
export function lostEngineAccessNoticeId(row: Pick<InboxLostAccess, "botId" | "cause" | "at">): string {
  return `engine-access:${row.botId}:${row.cause}:${row.at}`;
}
