import type { StoredMessage } from "../agent-api.ts";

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
