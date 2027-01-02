import { useLayoutEffect, useRef, useState } from "react";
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

/** The place a request is asked from. Another sender gives a waiting email a
 * new request id on the same message, so what remembers the request the person
 * is on remembers this, never the id alone (#9799). */
export function approvalPlace(pending: Pending): string {
  return JSON.stringify([pending.threadId, pending.message.id]);
}

export function stepperKey(pending: Pending): string {
  return pending.threadId === undefined ? pending.requestId : JSON.stringify([pending.threadId, pending.requestId]);
}

const stepperAt = (approvals: readonly Pending[], picked: string | undefined) =>
  picked === undefined ? -1 : approvals.findIndex((pending) => approvalPlace(pending) === picked || stepperKey(pending) === picked);

/** Which of several pending approvals is on screen: the one picked, else the
 * oldest. Following the request (not a number) keeps the same one in view
 * when another is answered and leaves the list. */
export function stepperIndex(approvals: readonly Pending[], picked: string | undefined): number {
  return Math.max(0, stepperAt(approvals, picked));
}

/** The stepper's position. While the request on screen still waits it stays on
 * screen, picked or not: no other request takes its place under the pointer. */
export function useStepper(approvals: readonly Pending[], initial?: string): [number, (place: string) => void] {
  const [picked, pick] = useState(initial);
  const shown = useRef<string | undefined>(undefined);
  const at = stepperAt(approvals, picked);
  const index = at >= 0 ? at : stepperIndex(approvals, shown.current);
  const current = approvals[index];
  useLayoutEffect(() => { shown.current = current && approvalPlace(current); });
  return [index, pick];
}
