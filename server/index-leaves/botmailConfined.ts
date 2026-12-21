// @ts-nocheck
/** botmailConfined (#1388). Pure move from server/index.ts. */
import { botmailRunConfined, ownerSentRunKeepsSecrets } from "../mail/bot-inbound-mail.ts";
import { turnRoutineRun } from "../turns/turn-routine-run.ts";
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
  return botmailConfined;
}

/** Whether a turn its trigger confines is also refused the saved secrets:
 * every confined turn, except a turn of the run the bot's owner started
 * from their own verified line (ownerSentRunKeepsSecrets), for the owner's
 * own secrets. The proof is read on the run the turn under way carried
 * itself at its admission (turnRoutineRun), never on another run of the
 * same conversation and never inherited from an earlier request: a
 * conversation its trigger keeps can hold a proved run that waits and
 * another sender's run at work. Fails closed: a confined turn that carries
 * no run, names a run that is not active on this conversation, or whose
 * proof cannot be read, is refused. */
export function botmailSecretsConfined(host: Host, threadId: string): boolean {
  if (!host.botmailConfined(threadId)) return false;
  try {
    const run = turnRoutineRun(host, threadId);
    const bot = run ? host.store.bot(run.botId) : null;
    return !(bot && ownerSentRunKeepsSecrets(run, host.vaultPrincipalForThread(threadId), host.effectiveBotOwner(bot)));
  } catch {
    return true;
  }
}
