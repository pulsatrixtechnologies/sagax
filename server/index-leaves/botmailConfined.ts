// @ts-nocheck
/** botmailConfined (#1388). Pure move from server/index.ts. */
import { botmailRunConfined } from "../mail/bot-inbound-mail.ts";
import { ownerRoutineKeepsSecrets, routineRunDefinitions, routineTurnOrigins } from "../routines/routine-origin.ts";
import { listedRun } from "../routines/routine-lookup.ts";
export type Host = Record<string, any>;

export function createBotmailConfined(getHost: () => Host): any {
function botmailConfined(threadId: string) {
  const host = getHost();
  const { approvalModeFor } = host;

  try {
    // 2026-10-30: a proactive wake an email started is confined the same way
    if (host.activeRoutineRunForThread(threadId)?.proactive?.confined) return true;
    const run = host.activeRoutineRunForThread(threadId);
    const bot = run ? host.botForThread(run.botId, threadId) : null;
    const authorizedFull = Boolean(bot && approvalModeFor(bot) === "full" && !host.orgDeniesFull(bot)
      && host.supportsApprovalMode(bot.modelSelection, "full") && host.routineOwnerAuthorizationFor(bot, threadId));
    return botmailRunConfined(run, (id) => host.webhooks.list().find((hook) => hook.id === id) ?? null, authorizedFull);
  } catch {
    return false;
  }

}
/** Whether this turn reads no saved secret: a confined turn, except the one
 * the trigger of a registered routine started while that routine's creator
 * owns the bot (server/routines/routine-origin.ts). `turn`: the calling
 * turn's own identifier, named by every caller; a caller that cannot name
 * it is refused, never taken for the turn under way on the conversation.
 * `reader`: whose secrets the caller is about to read, when it names them
 * itself; they must be the turn's own. Every fact is read now, from the
 * server's records; a doubt keeps it confined. */
function secretsConfined(threadId: string, turn: string | undefined, reader?: string | null) {
  if (!botmailConfined(threadId)) return false;
  const host = getHost();
  try {
    const currentTurn = host.directTurnGenerationByThread.get(threadId);
    const asking = typeof turn === "string" && turn ? turn : undefined;
    if (!asking) return true;
    const origin = routineTurnOrigins.of(asking);
    if (!origin) return true;
    const run = listedRun(host.routines, origin.runId) ?? null;
    // the stored bot, never a turn's snapshot: its owner as of now
    const bot = run ? host.store.bot(run.botId) : null;
    const hook = run?.webhookId ? host.webhooks.list().find((entry) => entry.id === run.webhookId) : undefined;
    return !ownerRoutineKeepsSecrets({
      turn: asking,
      currentTurn,
      currentCapabilityTurn: host.activeInternalGenerationByThread.get(threadId),
      threadId,
      botId: bot?.id,
      origin,
      run,
      routine: run ? host.routines?.getRoutine(run.routineId) ?? null : null,
      triggerRoutineId: hook?.routineId,
      queuedFrom: routineRunDefinitions.of(run?.id),
      owner: bot ? host.effectiveBotOwner(bot) : "",
      secretsOf: reader === undefined || (reader && reader.trim().toLowerCase() === host.vaultPrincipalForThread(threadId)?.trim().toLowerCase())
        ? host.vaultPrincipalForThread(threadId) : null,
    });
  } catch {
    return true;
  }
}
  return Object.assign(botmailConfined, { secrets: secretsConfined });
}
