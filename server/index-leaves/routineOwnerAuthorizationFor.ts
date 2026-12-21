// @ts-nocheck
/** routineOwnerAuthorizationFor (#1388). Pure move from server/index.ts. */
import { listedRun } from "../routines/routine-lookup.ts";
import { runsJudged } from "../routines/turn-run.ts";
export type Host = Record<string, any>;

export function createRoutineOwnerAuthorizationFor(getHost: () => Host): any {
/** `ofRun`: the run the caller already judges. Without it, the run the
 * conversation's turn was started for; several runs at work there and none
 * known as the turn's: no grant. */
function routineOwnerAuthorizationFor(bot: BotRecord, threadId: string, ofRun?: RoutineRun) {
  const host = getHost();

  const speaker = host.turnSpeakers.get(threadId);
  const carried = speaker?.origin === "peer" ? speaker.routineOwnerAuthorization : undefined;
  if (speaker?.origin === "peer" && !carried) return null;
  if (speaker && speaker.origin !== "owner-routine" && speaker.origin !== "peer") return null;
  const judged = carried || ofRun ? [] : runsJudged(host.routines, threadId, () => host.activeRoutineRunForThread(threadId));
  const run = carried ? listedRun(host.routines, carried.runId) ?? null : ofRun ?? (judged.length === 1 ? judged[0] : null);
  if (!run) return null;
  const rootBot = host.store.bot(run.botId);
  const routine = host.routines?.getRoutine(run.routineId) ?? null;
  const hook = run.webhookId ? host.webhooks.list().find((entry) => entry.id === run.webhookId) : undefined;
  const grant = host.routineOwnerAuthorization({
    run, routine,
    rootBotOwner: rootBot ? host.effectiveBotOwner(rootBot) : "",
    receivingBotOwner: host.effectiveBotOwner(bot),
    webhookRoutineId: hook?.routineId
  });
  if (!grant || (carried && (carried.routineId !== grant.routineId || carried.botId !== grant.botId || carried.principalId !== grant.principalId))) return null;
  if (speaker?.origin === "peer" && host.peerOwnerPrincipal(speaker)?.trim().toLowerCase() !== grant.principalId) return null;
  return grant;

}
  return routineOwnerAuthorizationFor;
}
