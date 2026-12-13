import type { NotificationTarget } from "@/lib/notify";

/** The store action that scrolls a conversation to one message. It is declared
 * here and ./model takes it into its Action union: this file imports nothing
 * from ./model, which imports it (an import cycle otherwise). */
export type FocusMessageAction = { type: "focusMessage"; threadId: string; messageId: string; matchText?: string; segment?: true };

/** #2909: a question, approval or needs-you notification opens the chat ON
 * its card: the conversation scrolls to the message that holds it. */
export function focusNotificationCard(dispatch: (action: FocusMessageAction) => void, target: NotificationTarget, fallbackThreadId?: string): void {
  const threadId = target.threadId || fallbackThreadId;
  if (!target.cardId || !threadId) return;
  dispatch({ type: "focusMessage", threadId, messageId: target.cardId });
}
