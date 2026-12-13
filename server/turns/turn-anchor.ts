import type { StoredMessage } from "../stored-message.ts";
import { asksForWork } from "../routes/bot-activity.ts";

export interface TurnAnchorDeps {
  /** A conversation's stored messages, oldest first. Never wakes anything. */
  messages(threadId: string): StoredMessage[];
  /** #6089: the bot that opened the conversation, and its delegation. */
  threadOpener?(agentId: string, threadId: string): { delegationId?: string; botId: string } | undefined;
  /** #2858: the prompts still waiting in this conversation's queue
   * (chat_followups rows not yet settled), with the id a queued send's handle
   * is anchored on. They survive a restart; a pending send_prompt receipt
   * checks them as well as the transcript. queuedAt is when the item was
   * queued (payload.queuedAt): only an item queued at or after the receipt's
   * issued_at can be that send. peerBotId: the bot that sent it. */
  queuedPrompts?(threadId: string): Array<{ id: string; text: string; queuedAt: number; peerBotId?: string }>;
  /** #6089: a bot's queued prompt with no send id was cancelled here (its
   * sender is no longer known). */
  hasCancelledUnidentifiedPrompt?(agentId: string, threadId: string): boolean;
}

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
export function legacyDelegationAnchor(deps: TurnAnchorDeps,
  agentId: string, threadId: string, senderId: string): string | null | undefined {
  const opener = deps.threadOpener?.(agentId, threadId);
  if (!opener?.delegationId || opener.botId !== senderId) return undefined;
  const otherPrompt = deps.messages(threadId).some(row => row.role === "user" && row.queueId && row.peerBotId === senderId)
    || deps.queuedPrompts?.(threadId).some(row => row.peerBotId === senderId)
    || deps.hasCancelledUnidentifiedPrompt?.(agentId, threadId);
  return otherPrompt ? null : opener.delegationId;
}
