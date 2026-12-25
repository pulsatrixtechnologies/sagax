// @ts-nocheck
/** strictCardRule (#1388). Pure move from server/index.ts. */
import { answersOutside } from "../approvals/mail-rule.ts";
import { callStepUpClasses } from "../auth/step-up-gate.ts";
export type Host = Record<string, any>;

export function createStrictCardRule(getHost: () => Host): any {
function strictCardRule(   bot: BotRecord,   threadId: string,   call: { botId: string; tool: string; input?: string; cwd?: string },   kind: "admin" | "holder",   stepUpCall: Parameters<typeof callStepUpClasses>[0],   outside: string | false = false, ) {
  const host = getHost();
  const { matchOwnerRule } = host;

  // #2091 (decided 2026-11-05): every rule the person kept answers, the whole
  // tool included; no scope is filtered out "by caution"
  // `outside`: the source that asked, by email or by text, where only a rule that says so answers (M-20261224-016); an
  // application's request is answered by none (#9826)
  const rules = host.ownerApprovals.adminRulesForBot(bot.id).filter((rule) => (!outside || answersOutside(rule, outside))
    && (host.strictRuleQualifies(rule.ownerId, bot, kind) || (outside && host.strictRuleQualifies(rule.ownerId, bot, "holder"))));
  if (!rules.length) return undefined;
  const classes = callStepUpClasses(stepUpCall, host.threadActionClassContext(bot.id, threadId));
  for (const rule of rules) {
    if (classes.length && host.securityKeys.required(rule.ownerId, classes, rule.ownerId).length) continue;
    const match = matchOwnerRule([rule], { ownerId: rule.ownerId, ...call });
    if (match) return match;
  }
  return undefined;

}
  return strictCardRule;
}
