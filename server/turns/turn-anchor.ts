import type { AgentApiDeps, StoredMessage } from "../agent-api.ts";
import { asksForWork } from "../routes/bot-activity.ts";

/** A new request ends the previous handle's transcript slice: a line that
 * asks for work (server/routes/bot-activity.ts), less the person's answer to
 * a question card of the turn (#2922), which continues it. */
export function isTurnPrompt(message: StoredMessage): boolean {
  return asksForWork(message) && !message.replyToId && (message.role !== "user" || (message.kind ?? "text") === "text");
}

/** Index of the prompt that anchors a handle, or -1 when it is not in the
 * transcript yet. */
export function turnAnchorIndex(messages: readonly StoredMessage[], anchor: { id: string | null; at: number }): number {
  if (anchor.id) {
    // #2575: a queued send is stored when its own turn starts, under a new
    // id that carries the queueId the handle names, and a delegation under
    // its request line. Until then the anchor is not in the transcript:
    // never borrow another prompt's line.
    return messages.findIndex(message => message.id === anchor.id || message.queueId === anchor.id ||
      (message.roomRequest?.phase === "request" && message.roomRequest.id === anchor.id));
  }
  // A send that answered no id: its issue time is taken before the prompt is
  // posted, so the prompt is the first request at or after it, never one
  // written before.
  return messages.findIndex(message => message.at >= anchor.at && isTurnPrompt(message));
}

/** #6089: an older bot handle (send_to_bot, a queued send) named no prompt.
 * The delegation its sender opened the conversation with, when that sender
 * sent nothing else there; null when it also queued a prompt (a cancelled
 * queue entry loses its sender, so any one counts): the handle is then read
 * from thread_id; undefined when the sender did not open it. */
export function legacyDelegationAnchor(deps: Pick<AgentApiDeps, "threadOpener" | "messages" | "queuedPrompts" | "hasCancelledUnidentifiedPrompt">,
  agentId: string, threadId: string, senderId: string): string | null | undefined {
  const opener = deps.threadOpener?.(agentId, threadId);
  if (!opener?.delegationId || opener.botId !== senderId) return undefined;
  const otherPrompt = deps.messages(threadId).some(row => row.role === "user" && row.queueId && row.peerBotId === senderId)
    || deps.queuedPrompts?.(threadId).some(row => row.peerBotId === senderId)
    || deps.hasCancelledUnidentifiedPrompt?.(agentId, threadId);
  return otherPrompt ? null : opener.delegationId;
}
