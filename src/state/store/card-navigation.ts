import type { NotificationTarget } from "@/lib/notify";
import type { Action } from "./model";

/** #2909: a question, approval or needs-you notification opens the chat ON
 * its card: the conversation scrolls to the message that holds it. */
export function focusNotificationCard(dispatch: (action: Action) => void, target: NotificationTarget, fallbackThreadId?: string): void {
  const threadId = target.threadId || fallbackThreadId;
  if (!target.cardId || !threadId) return;
  dispatch({ type: "focusMessage", threadId, messageId: target.cardId });
}
