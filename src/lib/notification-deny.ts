// Deny from the desktop notification. The card and Always allow stay as they
// are. A card this screen already shows as settled is left alone: the first
// answer, including one from another device, is the one that counts. A card
// this screen has not loaded yet still goes to the same respond path, which
// keeps that first answer.
import { notifyDenyFailure, type NotificationTarget } from "./notify";
import type { Action } from "@/state/store/model";
import type { OptionCardData } from "@/state/store/model-cards";
import { DENIED_BY_THE_USER } from "../../shared/refused-call-notes";

type CardFace = Pick<OptionCardData, "requestId" | "answered" | "dismissed" | "expired">;
type MessageHolder = { threadId: string; messages?: Array<{ card?: CardFace }> };

export function notificationDenyAction(
  state: { bots: MessageHolder[]; groups: MessageHolder[] },
  target: Partial<NotificationTarget>,
): Extract<Action, { type: "decideRequest" }> | null {
  const threadId = target.threadId ?? "";
  const requestId = target.requestId ?? "";
  if (!threadId || !requestId) return null;
  const matches = (holder: MessageHolder) => holder.threadId === threadId;
  const thread = state.groups.find(matches) ?? state.bots.find(matches);
  const card = thread?.messages?.find(row => row.card?.requestId === requestId)?.card;
  if (card?.answered || card?.dismissed || card?.expired) return null;
  return {
    type: "decideRequest",
    threadId,
    requestId,
    behavior: "deny",
    message: DENIED_BY_THE_USER,
    settle: { answered: "deny" },
    resumes: true,
    onError: () => notifyDenyFailure({ ...target, botId: target.botId ?? "", threadId, requestId }),
  };
}
