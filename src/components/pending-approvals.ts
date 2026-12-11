import type { Message } from "@/state/store";
import { isPersistentQuestionCard } from "../../shared/ask-question";

export interface Pending {
  message: Message;
  requestId: string;
  tool: string;
  /** the narrow grant "always allow" writes, computed server-side */
  allowKey?: string;
  allowSession?: boolean;
  commandAllowlist?: { command: string; cwd: string; providerInstanceId: string };
  detail: string;
  held?: string;
  heldCode?: string;
  /** Asked by a parallel task of this conversation (shared/parallel-tasks.ts):
   * its own thread, where the answer goes, and its name for the card. */
  threadId?: string;
  parallelTitle?: string;
  /** A bot-to-bot conversation's card (WireBot.waitingApprovals): the bot
   * that asked ("" when its name is unknown). */
  askedBy?: string;
}

/** Open approvals on a thread, in their original order. */
export function pendingApprovals(messages: Message[]): Pending[] {
  return messages
    // An expired proposal is terminal: it must not take over the composer
    // or offer its decision buttons anywhere.
    // A meeting's consent card is answered on the card itself, in the chat
    // (MeetingCard), never from the composer's approval stepper.
    .filter((m) => {
      const card = m.card;
      // A question is not an approval, even when its question tool is still
      // on the card. That tool used to float a pending-approval card over it.
      return m.kind === "options" && Boolean(card?.requestId) && Boolean(card?.tool)
        && !isPersistentQuestionCard(card)
        && !card?.meetingRequest && !card?.phoneCallConsent
        && !card?.answered && !card?.dismissed && !card?.expired;
    })
    .map((m) => ({
      message: m,
      requestId: m.card!.requestId!,
      tool: m.card!.tool!,
      allowKey: m.card!.approvalOrigin ? m.card!.approvalOrigin.allowKey : m.card!.allowKey,
      allowSession: m.card!.allowSession,
      commandAllowlist: m.card!.commandAllowlist,
      detail: m.card!.subtitle,
      held: m.card!.held,
      heldCode: m.card!.heldCode,
      ...(m.card!.approvalOrigin ? { threadId: m.card!.approvalOrigin.threadId, askedBy: m.from?.name ?? "" } : {}),
    }));
}
