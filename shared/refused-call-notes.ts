// What a call the person refused returns (#5658): the note Sagax gives a tool
// call when the person answered no to its card, or the card expired or was
// cancelled. Every producer writes its sentence from here, and the
// unfinished-turn guard (server/turns/unfinished-turn.ts) reads the same
// constants, so a refusal is never continued as a tool's failure. A leaf:
// the guard cannot import the producers (peers/peer-approval.ts imports
// waits/waiting-on-person.ts, which imports the guard).

/** The person's own no on a card: the default deny message of the approval
 * cards, the inbox and reach-me, and the start of its variants (", on a
 * call.", ", on a live call.", ", on a group call.", an edited post). */
export const DENIED_BY_THE_USER_WORDS = "Denied by the user";
export const DENIED_BY_THE_USER = `${DENIED_BY_THE_USER_WORDS}.`;
/** Claude's permission prompt when the person's no carries no message. */
export const DENIED_FROM_SAGAX = "Denied from Sagax";
/** A chat engine's call whose card was denied or expired. */
export const PERMISSION_DENIED_NOT_EXECUTED = "Permission denied or expired; the tool was not executed.";
/** A held request nobody answered before the turn ended. */
export const HELD_REQUEST_EXPIRED = "Nobody answered this approval before the turn ended, so it was declined.";
/** A card nobody answered in time. */
export const APPROVAL_EXPIRED = "Nobody answered this approval in time, so it was declined.";

/** A held connector call the person declined: "The call to <app> (<tool>)
 * was declined, so it was not run." */
export const CALL_DECLINED_TAIL = "was declined, so it was not run.";
export function connectorCallDeclined(app: string, toolId: string): string {
  return `The call to ${app} (${toolId}) ${CALL_DECLINED_TAIL}`;
}

/** The sandbox bridge's refusal: "Refused: " and the person's deny message,
 * or the default reason. */
export const SANDBOX_REFUSED_PREFIX = "Refused: ";
export const APPROVAL_DECLINED = "the approval was declined";
export function sandboxRefusal(message: string | undefined): string {
  return `${SANDBOX_REFUSED_PREFIX}${message?.trim() || APPROVAL_DECLINED}`;
}

/** A teammate-contact card (ask_bot, delegate_bot): each outcome's words,
 * and the error the call returns, one outcome or several joined. */
export const PEER_REFUSAL = {
  deny: "denied by user",
  expired: "the approval card expired without an answer",
  cancelled: "the approval was cancelled before a decision",
} as const;
export type PeerRefusalOutcome = keyof typeof PEER_REFUSAL;
export const NO_WORK_SENT = "; no work sent.";
export const PEER_DENIED_NO_WORK = `Denied by user${NO_WORK_SENT}`;
export function peerRefusalError(outcomes: readonly PeerRefusalOutcome[]): string {
  return outcomes.every((outcome) => outcome === "deny") ? PEER_DENIED_NO_WORK
    : `${outcomes.map((outcome) => PEER_REFUSAL[outcome]).join("; ")}${NO_WORK_SENT}`;
}
