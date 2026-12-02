import type { AgentApiDeps, StoredMessage } from "../agent-api.ts";

/** A new request ends the previous handle's transcript slice. Replies to an
 * existing question card and the result of a delegation continue its slice. */
export function isTurnPrompt(message: StoredMessage): boolean {
  return message.roomRequest?.phase === "request" ||
    (message.role === "user" && (message.kind ?? "text") === "text" && !message.replyToId);
}

export function turnAnchorIndex(messages: readonly StoredMessage[], anchor: { id: string | null; at: number }): number {
  if (anchor.id) {
    // Queued sends and delegations have an identity before their message exists.
    return messages.findIndex(message => message.id === anchor.id || message.queueId === anchor.id ||
      (message.roomRequest?.phase === "request" && message.roomRequest.id === anchor.id));
  }
  // Older handles have only their issue time. Prefer the request present at
  // issuance (including the existing clock tolerance), then the first to arrive.
  const existing = messages.findLastIndex(message => message.at <= anchor.at &&
    message.at >= anchor.at - 1_000 && isTurnPrompt(message));
  return existing >= 0 ? existing : messages.findIndex(message => message.at > anchor.at && isTurnPrompt(message));
}

/** A legacy handle carried no operation tag. A queue entry from its own
 * sender and the thread's original delegation could produce the same bytes. */
export function legacyDelegationAnchor(deps: Pick<AgentApiDeps, "threadOpener" | "messages" | "queuedPrompts" | "hasCancelledUnidentifiedPrompt">,
  agentId: string, threadId: string, senderId: string): { id: string } | { ambiguous: true } | undefined {
  const opener = deps.threadOpener?.(agentId, threadId);
  if (!opener?.delegationId || opener.botId !== senderId) return;
  const otherPrompt = deps.messages(threadId).some(row => row.role === "user" && row.queueId && row.peerBotId === senderId)
    || deps.queuedPrompts?.(threadId).some(row => row.peerBotId === senderId)
    // A legacy bot send had no sendId. Cancellation erases its sender from the payload.
    || deps.hasCancelledUnidentifiedPrompt?.(agentId, threadId);
  return otherPrompt ? { ambiguous: true } : { id: opener.delegationId };
}
