// @ts-nocheck
/** botmailConfined (#1388). Pure move from server/index.ts. */
import { botmailRunConfined } from "../mail/bot-inbound-mail.ts";
import { runHandingOn, runsJudged } from "../routines/turn-run.ts";
export { runHandingOn };
export type Host = Record<string, any>;

export function createBotmailConfined(getHost: () => Host): any {
function botmailConfined(threadId: string) {
  const host = getHost();
  const { approvalModeFor } = host;

  try {
    // A turn is judged on the run it was started for. When that run is not
    // known, it is confined as soon as one run at work in its conversation is.
    return runsJudged(host.routines, threadId, () => host.activeRoutineRunForThread(threadId)).some((run) => {
      // 2026-10-30: a proactive wake an email started is confined the same way
      if (run.proactive?.confined) return true;
      const bot = host.botForThread(run.botId, threadId);
      const authorizedFull = Boolean(bot && approvalModeFor(bot) === "full" && !host.orgDeniesFull(bot)
        && host.supportsApprovalMode(bot.modelSelection, "full") && host.routineOwnerAuthorizationFor(bot, threadId, run));
      return botmailRunConfined(run, (id) => host.webhooks.list().find((hook) => hook.id === id) ?? null, authorizedFull);
    });
  } catch {
    return false;
  }

}
  return botmailConfined;
}
