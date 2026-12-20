// #6645, the regression of #5554: Grok answers a session whose stored history
// was written under another model with
// "Invalid params: This session's conversation history is incompatible with
// the current model. Please start a new session. (session/prompt)". Seen after
// a mid-thread model or engine switch (a scheduled move back, an automatic
// account move after a usage cap reset), at random, and the raw words reached
// the chat: the person had to start a new session by hand.
//
// The #5554 guard compares models Sagax KNOWS to differ (grokAcceptsLoaded-
// Session, turn-establish). What still got through was a session that reports
// the very model the turn asked for while its stored history cannot be replayed
// on it (the check passes, the prompt is refused), so the driver now rebuilds
// the thread in a fresh session when this refusal arrives, the way it does
// when a session cannot be loaded at all (server/resume-recovery.ts).
//
// Pure: the driver owns the sessions; this recognises the refusal.

/** Grok refusing a session because its stored history cannot be replayed on
 * the model the session now runs, in the wording seen on the production
 * server (grok 1.0.x): "This session's conversation history is incompatible
 * with the current model. Please start a new session." The surrounding ACP
 * wrapper ("Invalid params: ... (session/prompt)") is part of the same text.
 * A refusal that names a session id ("Session ... not found") is a different
 * failure and does not match (acpMissingSession handles those). */
const INCOMPATIBLE_HISTORY = /\bconversation history (?:is|are) incompatible\b/i;

/** Whether an engine refusal says the session's stored history cannot be
 * replayed on the model the session now runs (#6645). */
export function isIncompatibleHistoryText(text: unknown, driver?: string): boolean {
  if (typeof text !== "string") return false;
  if (INCOMPATIBLE_HISTORY.test(text)) return true;
  return driver === "antigravityAgent" && /summari[sz]/i.test(text) && /\bhistory\b/i.test(text)
    && /inline[ _-]media/i.test(text) && /exceed|too (?:large|many)|over budget/i.test(text);
}

/** The one row a person reads when the engine refuses the session's history:
 * the conversation goes on in a new session, and the next send is what opens
 * it (the driver marked the thread for the rebuild). Kept clear of the words
 * classifyError reads as an account or transient failure, so nothing retries
 * it as one. */
export function historyRefusedMessage(engine: string, replayed: boolean): string {
  return replayed
    ? `${engine} could not replay this conversation's history on the model the bot now runs on, so the conversation goes on in a new session that was given its summary. Send the message again to carry on.`
    : `${engine} could not replay this conversation's history on the model the bot now runs on, so the conversation starts fresh in a new session. Send the message again to carry on.`;
}