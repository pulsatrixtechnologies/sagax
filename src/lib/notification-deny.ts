// Deny from the desktop notification. The card and Always allow stay as they
// are. A card this screen already shows as settled is left alone: the first
// answer, including one from another device, is the one that counts. A card
// this screen has not loaded yet still goes to the same respond path, which
// keeps that first answer.
import type { Action } from "@/state/store/model";
import { DENIED_BY_THE_USER } from "../../shared/refused-call-notes";

type CardFace = {
  requestId?: string;
  answered?: unknown;
  dismissed?: boolean;
  expired?: boolean;
};

type MessageHolder = { messages?: Array<{ card?: CardFace }> };

export function notificationDenyAction(
  state: { bots: MessageHolder[]; groups: MessageHolder[] },
  target: { threadId?: string; requestId?: string },
): Extract<Action, { type: "decideRequest" }> | null {
  const threadId = target.threadId ?? "";
  const requestId = target.requestId ?? "";
  if (!threadId || !requestId) return null;
  if (alreadySettled(state, requestId)) return null;
  return {
    type: "decideRequest",
    threadId,
    requestId,
    behavior: "deny",
    message: DENIED_BY_THE_USER,
    settle: { answered: "deny" },
    resumes: true,
  };
}

function alreadySettled(
  state: { bots: MessageHolder[]; groups: MessageHolder[] },
  requestId: string,
): boolean {
  const rows = [...state.bots, ...state.groups].flatMap((holder) => holder.messages ?? []);
  const card = rows.find((row) => row.card?.requestId === requestId)?.card;
  if (!card) return false;
  return Boolean(card.answered || card.dismissed || card.expired);
}
