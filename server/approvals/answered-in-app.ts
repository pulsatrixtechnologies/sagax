// The person's yes in the app to one request of a turn nothing proves the sender of (request-pipeline/unproven-action.ts):
// while that very request is served, what asks whether it may apply at once reads yes, so one action is one card. It
// belongs to the request and ends with its answer: nothing it leaves at work keeps it, nor does another request.
import { AsyncLocalStorage } from "node:async_hooks";

interface Yes { threadId: string; open: boolean }
const answered = new AsyncLocalStorage<Yes>();

/** From here on, this request is the one the person allowed. Called by the function that serves it, never by one it
 * awaits: what a function awaited sets ends with it. */
export function goOnAnswered(threadId: string, response: { once(event: "close", done: () => void): unknown }): void {
  const yes: Yes = { threadId, open: true };
  response.once("close", () => { yes.open = false; });
  answered.enterWith(yes);
}

/** Whether what runs now serves a request the person allowed, asked from that conversation. */
export function answeredInApp(threadId: string): boolean {
  const yes = answered.getStore();
  return yes?.open === true && yes.threadId === threadId;
}
