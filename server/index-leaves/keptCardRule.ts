/** The Always allow kept for a card that is not an engine's own tool call, and what such a card offers to keep. Moved from
 * server/index.ts with the rule of a text's card (approvals/unproven-rule.ts). */
import type { StepUpClass } from "../../shared/step-up.ts";
import { ruleCoversExactScope, type OwnerRule } from "../approvals/owner-approval.ts";
import { answersOutside } from "../approvals/mail-rule.ts";
import { beforeNarrowed, exactCandidate, saysAll } from "../approvals/unproven-rule.ts";
import type { BotRecord } from "../store.ts";
export type Host = Record<string, any>;

interface Candidate { tool: string; scope: Record<string, string>; from?: OwnerRule["from"] }

/** The rule among those that answers what a card asks. `outside`: the source that asked it, a text, an email or an
 * application; null in the person's own turn. `exact`: the candidate narrowed to that request, when it is known; else only
 * a rule kept in the person's own turns that says it answers from outside may. */
export function keptRuleFor(rules: readonly OwnerRule[], candidate: Candidate, outside: string | null, exact: Candidate | undefined = candidate.from === "unproven" ? candidate : undefined): OwnerRule | undefined {
  const own = beforeNarrowed(candidate);
  return (outside !== null && exact ? rules.find((rule) => rule.from === "unproven" && ruleCoversExactScope(rule, exact.tool, exact.scope)) : undefined)
    ?? rules.find((rule) => rule.from !== "unproven" && (outside === null || answersOutside(rule)) && ruleCoversExactScope(rule, own.tool, own.scope));
}

export function createKeptCardRule(getHost: () => Host) {
  /** 2026-10-19 ("Toujours permettre" on every card): the Always allow the person who answers this bot's cards kept for a
   * card that is not an engine's own tool call (a held action, a send, a proposal), the very same scope key for key; none
   * while a security key of theirs protects one of the classes. #2091 (decided 2026-11-05): a guest's turn is answered by
   * the rule like any other.
   * D-20261222-102, M-20261224-016: what a text or an email asked for is answered by a rule kept for that very card from
   * that source (or for its whole tool, by email), and such a rule answers nothing else. A card already drawn there carries
   * it (botmailConfined.mark). Any other rule answers there only when it says it does (OwnerRule.outside): then what an
   * application the person authorized asked (#9826) as much as an email or a text [D-20261225-002]. */
  function keptCardRule(bot: BotRecord, threadId: string, candidate: Candidate, classes: readonly StepUpClass[] = [], from?: string): OwnerRule | undefined {
    const host = getHost();
    const answerer = host.approvalOwnerId(bot, threadId);
    if (!answerer) return undefined;
    if (classes.length && host.securityKeys.required(answerer, [...classes], answerer).length) return undefined;
    const source: string | null = from ?? host.botmailConfined.askedBy(threadId);
    const rules: OwnerRule[] = host.ownerApprovals.rulesOf(answerer, bot.id).filter((rule: OwnerRule) => rule.botId === bot.id);
    if (source === null) return keptRuleFor(rules, candidate, null);
    const asked = candidate.from === "unproven" ? candidate : saysAll(candidate) ? exactCandidate({ description: "", ...candidate }, null, source) : openCard(host, threadId, candidate.tool);
    return keptRuleFor(rules, candidate, source, asked);
  }

  /** What the card of that kind still open there offers to keep. */
  const openCard = (host: Host, threadId: string, tool: string): Candidate | undefined => host.store.messagesFor(threadId)
    .findLast(({ card }: any) => card?.ownerRule?.from === "unproven" && card.ownerRule.tool === tool && !card.answered && !card.dismissed && !card.expired)?.card.ownerRule;

  /** What a card offers to keep: the candidate itself, or, on a text's turn or an email's, all that the card proposes and
   * where it was asked from. `from`: that, when the card is asked where the turn itself is not confined. */
  function exactRule<T extends { tool: string; scope: Record<string, string>; description: string }>(threadId: string, candidate: T, proposed: unknown, from?: string): T & { from?: "unproven" } {
    const source: string | null = from ?? getHost().botmailConfined.askedBy(threadId);
    return source === null ? candidate : exactCandidate(candidate, proposed, source, ruleWordsFor(threadId));
  }

  /** The words the rule is said in: those of who answers the card. */
  function ruleWordsFor(threadId: string) {
    const host = getHost();
    const bot = host.store.botByThread(threadId);
    return bot ? host.serverApprovalWords(host.languageOfPerson(host.approvalOwnerId(bot, threadId))) : undefined;
  }
  return { keptCardRule, exactRule, ruleWordsFor };
}
