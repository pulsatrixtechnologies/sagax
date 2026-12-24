// @ts-nocheck
/** resolveAndSendRoutine (#1388). Pure move from server/index.ts. */
import { safetyForgetArmed, safetyRejectArmed } from "../safety/safety-review.ts";
import { cardNotRead, shownOfCard } from "../approvals/aimed-answer.ts";
export type Host = Record<string, any>;

export function createResolveAndSendRoutine(getHost: () => Host): any {
function resolveAndSendRoutine(   res: ServerResponse,   args: { botId: string; botName?: string; threadId: string; requestId: string; behavior: string; actorPrincipalId?: string; /** answered on a call */ spoken?: true; reviewedSha256?: string; /** what the answer says was shown of the card */ shown?: unknown },   _ownersAnswer = false,   revealKey = false, ) {
  const host = getHost();
  const { DATA_DIR, appendDecision } = host;

  const unread = args.spoken ? null : cardNotRead(host, args.threadId, args.requestId, { behavior: args.behavior, shown: args.shown, reviewed: args.reviewedSha256 });
  if (unread) return host.sendRoutineResolution(res, { claimed: true, state: "invalid", error: unread.body.error, status: unread.status }, revealKey);
  if (args.behavior === "allow") safetyForgetArmed(args.requestId);
  else if (args.behavior === "deny") safetyRejectArmed(args.requestId);
  const card = host.store.messagesFor(args.threadId).find(
    (message) => message.card?.requestId === args.requestId && message.card.routineRequest,
  )?.card;
  const result = host.routineRequests.resolve({ ...args, shown: shownOfCard(host, args.threadId, args.spoken) });
  if (
    result.claimed &&
    (result.state === "applied" || result.state === "denied")
  ) {
    appendDecision(DATA_DIR, {
      threadId: args.threadId,
      requestId: args.requestId,
      botId: args.botId,
      botName: args.botName,
      tool: card?.tool,
      summary: card?.subtitle,
      decision: result.state === "applied" ? "user-approved" : "user-denied",
      source: "user"
    });
  }
  return host.sendRoutineResolution(res, result, revealKey);

}
  return resolveAndSendRoutine;
}
