// send_prompt's own pieces beside server/agent-api.ts: the line a spoken send
// adds to its prompt, and what the audit records of a send.

/** The line a spoken send adds to its prompt (send_prompt `spoken`, lot 5 of
 * the device-access plan, #6559, M-20261129-037): the person hears the answer
 * read aloud by their voice client, so the agent answers short. Nothing else
 * changes: the same computers, tools and approval cards as any turn; the card
 * of an approval still goes to the person's phone and watch. */
export const SPOKEN_REPLY_NOTE = "[Spoken reply: the person hears your answer read aloud by their voice assistant. Answer in one to three short sentences, in plain words, with no list, table, link or code. When you wait for their OK, say it is on their phone.]";

/** The prompt of a spoken send: the person's words, then the spoken note. */
export function withSpokenReply(prompt: string): string {
  return `${prompt}\n\n${SPOKEN_REPLY_NOTE}`;
}

/** What the audit records of a send_prompt call: its arguments, and the
 * conversation its answer names. */
export function sendPromptAuditDetail(args: Record<string, unknown>, body: Record<string, unknown>): Record<string, unknown> {
  const detail: Record<string, unknown> = {};
  detail.mode = args.mode ?? "fire_and_forget";
  detail.onBusy = args.on_busy ?? "queue";
  detail.files = Array.isArray(args.files) ? args.files.length : 0;
  if (typeof body.thread_id === "string") detail.threadId = body.thread_id;
  if (typeof args.priority === "string") detail.priority = args.priority;
  if (args.spoken === true) detail.spoken = true;
  return detail;
}
