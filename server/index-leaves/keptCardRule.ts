/** The Always allow kept for a card that is not an engine's own tool call, and what such a card offers to keep. Moved from
 * server/index.ts with the rule of a text's card (approvals/unproven-rule.ts). */
import type { StepUpClass } from "../../shared/step-up.ts";
import { ruleCoversExactScope, type OwnerRule } from "../approvals/owner-approval.ts";
import { exactCandidate } from "../approvals/unproven-rule.ts";
import type { BotRecord } from "../store.ts";
export type Host = Record<string, any>;

interface Candidate { tool: string; scope: Record<string, string>; from?: OwnerRule["from"] }

export function createKeptCardRule(getHost: () => Host) {
  /** 2026-10-19 ("Toujours permettre" on every card): the Always allow the person who answers this bot's cards kept for a
   * card that is not an engine's own tool call (a held action, a send, a proposal), the very same scope key for key; none
   * while a security key of theirs protects one of the classes. #2091 (decided 2026-11-05): a guest's turn is answered by
   * the rule like any other.
   * D-20261222-102: what a text asked for is answered by a rule kept for that very card from that source, and such a rule
   * answers nothing else. A card already drawn there carries it (botmailConfined.mark). */
  function keptCardRule(bot: BotRecord, threadId: string, candidate: Candidate, classes: readonly StepUpClass[] = []): OwnerRule | undefined {
    const host = getHost();
    // A confined turn's card is always shown (D-20261222-024). A line nothing proves the sender of still has the
    // exact rule kept for that card from that source (D-20261222-102), which `asks` is.
    const confined = host.botmailConfined;
    if (typeof confined === "function" && confined(threadId) && !confined.asks(threadId)) return undefined;
    const answerer = host.approvalOwnerId(bot, threadId);
    if (!answerer) return undefined;
    if (classes.length && host.securityKeys.required(answerer, [...classes], answerer).length) return undefined;
    const asks = host.botmailConfined.asks(threadId);
    const asked: Candidate | undefined = !asks || candidate.from === "unproven" ? candidate : openCard(host, threadId, candidate.tool);
    if (!asked) return undefined;
    return host.ownerApprovals.rulesOf(answerer, bot.id).find((rule: OwnerRule) =>
      rule.botId === bot.id && (rule.from === "unproven") === asks && ruleCoversExactScope(rule, asked.tool, asked.scope));
  }

  /** What the card of that kind still open there offers to keep. */
  const openCard = (host: Host, threadId: string, tool: string): Candidate | undefined => host.store.messagesFor(threadId)
    .findLast(({ card }: any) => card?.ownerRule?.from === "unproven" && card.ownerRule.tool === tool && !card.answered && !card.dismissed && !card.expired)?.card.ownerRule;

  /** What a card offers to keep: the candidate itself, or, on a turn nothing proves the sender of, all that the card
   * proposes and where it was asked from. */
  function exactRule<T extends { tool: string; scope: Record<string, string>; description: string }>(threadId: string, candidate: T, proposed: unknown): T & { from?: "unproven" } {
    const source: string | null = getHost().botmailConfined.unprovenBy(threadId);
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
