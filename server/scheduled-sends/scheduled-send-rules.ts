// The organization's rules and the person's own, read against the exact
// operation one scheduled send leaves through (lot 2 of the send-later plan).
//
// No rule of our own is added: the organization's Refuse and Ask first rules
// (custom-approval-rules.json, `org`) and the person's own rules (the same
// file's person rows, and the owner's saved approval rules) answer through
// the deciders the app already has, on the very operation that leaves:
//   - the rules in the person's words: evaluateCustomRules (shared/custom-rules.ts),
//     whose facts read this send as an outward mail send, the same read every
//     other send gets;
//   - the owner's saved approval rules: matchOwnerRule (server/approvals/owner-approval.ts),
//     the matcher a permission card uses, with this send read as a card call.
// The same check runs at approval and again just before the claim, so a rule
// changed in between blocks the send, or holds it for the person's answer.
//
// Pure: the caller hands the rules it read; no store, no disk.

import { callFacts, evaluateCustomRules, type CallFacts, type CustomRule, type RuleProduct } from "../../shared/custom-rules.ts";
import { matchOwnerRule, type OwnerRule, type RuleCall } from "../approvals/owner-approval.ts";
import { envelopeOf, type ScheduledDraftContent } from "../../shared/scheduled-send.ts";
import { type EmailConnector } from "../../shared/email-draft-send.ts";

/** The tool name the rules read: the same name the draft card's approval
 * carries (server/index-leaves/requestEmailDraftSend.ts), so an organization
 * or person rule that names this send reads it as the send it is. */
export const SCHEDULED_SEND_RULE_TOOL = "send_email_draft";

/** The canonical provider operation of one send, as the rules read it: the
 * connector the send leaves through, named as an MCP server, with the send
 * verb. The product scoping of the organization's rules (shared/custom-rules.ts:
 * a rule that names a product covers only calls of that product) reads this
 * id: a Refuse or Ask first for one connector reaches a send that leaves
 * through it, and a send through another connector is not covered by it. */
export function scheduledSendOperationOf(connector: EmailConnector): string {
  const server = connector.id?.trim() || connector.label.trim();
  const id = server.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  // a single connector id reads as the bare server the owner's saved rules
  // match (normalizeRuleTool keeps `<server>__<tool>`), and behind the mcp
  // prefix the product facts carry the connector as their product
  return `mcp__${id || "mail"}__send_email`;
}

/** The facts the rules read for one send: the exact operation, the
 * recipients and the subject of the draft (never the body, never the Bcc
 * addresses, only how many), and the product the connector belongs to. The
 * connector's label stays in the operation id; no credential and no
 * sensitive argument enters the facts the deciders read. The body never
 * reaches the rules here or in the owner's rule call. */
export function scheduledSendRuleFacts(draft: ScheduledDraftContent, connector: EmailConnector): CallFacts {
  const envelope = envelopeOf(draft);
  return callFacts({
    tool: scheduledSendOperationOf(connector),
    input: JSON.stringify({
      to: envelope.to,
      cc: envelope.cc,
      ...(envelope.bcc.length ? { bccCount: envelope.bcc.length } : {}),
      subject: envelope.subject,
    }),
  });
}

/** Which rules decided this send, and what the approval records: only the
 * rule ids and their decision, never their words (the journal keeps bodies
 * and addresses out). */
export interface ScheduledSendRuleEvidence {
  /** Every rule that matched, in the order the deciders read them; empty
   * when no rule covers the send. */
  matched: Array<{ ruleId: string; decision: string }>;
  /** The rule that decided: none when no rule covers the send. */
  decided?: { ruleId: string; decision: "allow" | "ask" | "deny" };
}

export type ScheduledSendRuleVerdict =
  | { ok: true; evidence: ScheduledSendRuleEvidence }
  /** A rule refuses this send: it blocks at approval and before the claim. */
  | ({ ok: false; code: "denied" } & { evidence: ScheduledSendRuleEvidence })
  /** A rule holds it for the person's answer: the approval covers it only
   * with that answer recorded on this revision. */
  | ({ ok: false; code: "answer-required" } & { evidence: ScheduledSendRuleEvidence });

/** The card's own shape of this send, as the rules read it: the toolInput
 * of the draft card, without the Bcc addresses, only how many. */
function ruleCallInput(draft: ScheduledDraftContent): string {
  const envelope = envelopeOf(draft);
  return JSON.stringify({
    to: envelope.to,
    cc: envelope.cc,
    ...(envelope.bcc.length ? { bccCount: envelope.bcc.length } : {}),
    subject: envelope.subject,
  });
}

/** The operation as the owner's saved rules read it: the card's call, on the
 * canonical provider operation of the connector the send leaves through. */
function ownerRuleCall(input: { botId: string; ownerId: string; botOwnerId?: string }, draft: ScheduledDraftContent, connector: EmailConnector): RuleCall {
  return {
    ownerId: input.ownerId,
    ...(input.botOwnerId ? { botOwnerId: input.botOwnerId } : {}),
    botId: input.botId,
    tool: scheduledSendOperationOf(connector),
    input: ruleCallInput(draft),
  };
}

export interface ScheduledSendRuleRead {
  /** The rules in the person's words that can apply to this bot. */
  customRules: readonly CustomRule[];
  /** The owner's saved approval rules. */
  ownerRules: readonly OwnerRule[];
  /** The products this bot's servers declare, so a product rule reads. */
  products?: readonly RuleProduct[];
}

/** Which rules let this send: the evidence the approval records, and whether
 * the rules allow it as is, hold it for the person's answer, or refuse it.
 * An organization rule wins over the person's own of the same behaviour
 * (evaluateCustomRules orders them); a deny refuses, an ask keeps the
 * person's answer, whatever the owner's mode. */
export function scheduledSendRuleVerdict(
  input: { botId: string; ownerId: string; botOwnerId?: string },
  draft: ScheduledDraftContent,
  connector: EmailConnector,
  read: ScheduledSendRuleRead,
): ScheduledSendRuleVerdict {
  // the connector is part of the operation the rules read: a rule that names
  // a product covers only the send that leaves through that product
  const facts = scheduledSendRuleFacts(draft, connector);
  const decision = evaluateCustomRules(read.customRules, facts, {
    botId: input.botId,
    ...(read.products ? { products: read.products } : {}),
  });
  const owner = matchOwnerRule(read.ownerRules, ownerRuleCall(input, draft, connector));
  const matched: ScheduledSendRuleEvidence["matched"] = [];
  if (decision.kind !== "none") matched.push({ ruleId: decision.rule.id, decision: decision.kind });
  if (owner) matched.push({ ruleId: owner.id, decision: owner.behavior });
  const evidence: ScheduledSendRuleEvidence = { matched };
  // the decider: a deny first, then an ask, then an allow (deny > ask > allow)
  const decided = (id: string, decisionOf: "allow" | "ask" | "deny"): ScheduledSendRuleEvidence => ({ matched, decided: { ruleId: id, decision: decisionOf } });
  if (decision.kind === "deny" || owner?.behavior === "deny") return { ok: false, code: "denied", evidence: decided(decision.kind === "deny" ? decision.rule.id : owner!.id, "deny") };
  if (decision.kind === "ask" || owner?.behavior === "ask") return { ok: false, code: "answer-required", evidence: decided(decision.kind === "ask" ? decision.rule.id : owner!.id, "ask") };
  if (decision.kind === "allow" || owner?.behavior === "allow") return { ok: true, evidence: decided(decision.kind === "allow" ? decision.rule.id : owner!.id, "allow") };
  return { ok: true, evidence };
}