import { isOutsideLine } from "../../shared/outside-line.ts";
/** A bot-wide "waiting on you" slot outlives the thread that set it when
 * that thread is not the selected conversation. Closing the work thread
 * then leaves the roster saying the teammate is waiting on the user (#5011).
 * Another open thread that still waits keeps the slot. */
export function legacyWaitStillHeld(
  tasks: readonly { threadId: string; activity?: string; closedBy?: unknown }[],
  settledThreadId: string,
): boolean {
  return tasks.some((task) => task.threadId !== settledThreadId && !task.closedBy && task.activity === "waiting-on-you");
}

/** The active request keeps its sign-in failure through a restart. A resend clears it at dispatch. */
export function pendingSignInWait(path: readonly {
  role: string;
  requestPending?: boolean;
  requestCancelled?: boolean;
  requestSignInFailure?: string;
}[]): boolean {
  const request = path.findLast((message) => message.role === "user" && !isOutsideLine(message));
  return Boolean(request?.requestPending && !request.requestCancelled && request.requestSignInFailure);
}
