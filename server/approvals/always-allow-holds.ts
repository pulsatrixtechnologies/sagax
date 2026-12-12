// One verdict for "can an Always allow saved from this card answer the next
// call?" ([M-20261204-039]). Every surface that offers Always allow (the
// card in the conversation, the Approvals screen, the phone, the Primary
// Bot) reads it from the card, so none offers an answer that would be asked
// again as if it had been Allow once.
//
// It cannot hold when:
//   - a rule in words keeps the card (the organization's Ask first, or the
//     person's own): owner-approval.ts ownerVerdictOver reads it before any
//     allow rule, so the card comes back whatever was saved;
//   - the person's own STRUCTURED ask rule (Settings > Permissions) keeps the
//     card: owner-approval.ts ownerDecision answers {card, "ask-rule"} and
//     matchOwnerRule sorts ask above allow, so a saved allow never wins,
//     UNLESS the saved allow has the same identity as that ask rule: then
//     owner-approval-store.ts add() replaces the ask rule in place (one row)
//     and the next call does not ask (askRuleReplacedBy below). `ownerAsk`
//     is true only for an ask rule the saved allow would NOT replace;
//   - the organization turned standing grants off (custom-rules-org.ts), but
//     never for a call in the person's own sandbox.
import { standingGrantsAllowed } from "../rules/custom-rules-org.ts";

export function alwaysAllowHolds(input: { customDecision?: { kind: string } | null; ownerAsk?: boolean; ownSandbox?: boolean }): boolean {
  if (input.customDecision?.kind === "ask" || input.ownerAsk === true) return false;
  return standingGrantsAllowed({ ownSandbox: input.ownSandbox === true });
}

/** True when saving `candidate` (the rule a card's Always allow saves, for
 * this bot) replaces the matched ask rule in place, by the store's own
 * comparison (matchingRule), so the next call meets an allow, not the ask. */
export function askRuleReplacedBy(
  store: { matchingRule(input: any): { id: string } | undefined },
  askRule: { id: string },
  ownerId: string,
  botId: string,
  candidate: { tool: string; scope?: Record<string, unknown>; destructive?: unknown; from?: unknown } | undefined
): boolean {
  if (!candidate) return false;
  // saveOwnerRuleFromCard: a sagax_settings rule with no target is person-wide
  const savedBotId = candidate.tool === "sagax_settings" && !candidate.scope?.target ? null : botId;
  const found = store.matchingRule({
    ownerId, botId: savedBotId, tool: candidate.tool, scope: candidate.scope ?? {},
    ...(candidate.destructive ? { destructive: candidate.destructive } : {}),
    ...(candidate.from ? { from: candidate.from } : {}),
    behavior: "allow", description: ""
  });
  return found?.id === askRule.id;
}
