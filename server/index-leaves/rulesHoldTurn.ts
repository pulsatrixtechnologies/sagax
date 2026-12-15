// @ts-nocheck
/** rulesHoldTurn (#1388). Pure move from server/index.ts. */
import { callLineAsksTurn } from "../voice/call-line-check.ts";
export type Host = Record<string, any>;

export function createRulesHoldTurn(getHost: () => Host): any {
function rulesHoldTurn(bot: BotRecord, threadId: string, mandatoryOnly = false) {
  const host = getHost();
  const { isPrincipalId } = host;

  // A turn that works for a phone call whose line is asked before each
  // operation: its engine asks this server before each one it runs, as
  // under a rule, and this server answers at the bot's own level once the
  // line let it run (server/voice/call-line-check.ts).
  if (callLineAsksTurn(host, threadId)) return true;

  const owner = host.effectiveBotOwner(bot);
  const people = new Set<string>([host.approvalOwnerId(bot, threadId), owner]);
  const speaker = host.turnSpeakerPrincipals.get(threadId);
  if (speaker && isPrincipalId(speaker)) people.add(speaker);
  for (const person of people) {
    if (!person) continue;
    if (host.ownerApprovals.rulesOf(person, bot.id).some((rule) => rule.behavior !== "allow" && (rule.manual ? rule.ownerId === owner : !mandatoryOnly))) return true;
    if (host.customRules.rulesOf(person, bot.id).some((rule) => rule.enabled && rule.behavior !== "allow" && (!mandatoryOnly || rule.id.startsWith("orule_")))) return true;
  }
  return false;

}
  return rulesHoldTurn;
}
