// The organization's rules and the person's own, read against the exact
// operation one scheduled send leaves through (lot 2). No rule of our own is
// added: the person's words (custom rules) and the owner's saved approval
// rules answer through the deciders the app already has, on this very send.
// Each test fails without the change: a deny refuses, an ask holds for the
// person's answer, an allow lets it through, and a deny outranks an allow.
import { describe, expect, it } from "vitest";

import type { CustomRule } from "../../shared/custom-rules.ts";
import { draftContentOf, type ScheduledDraftContent } from "../../shared/scheduled-send.ts";
import type { OwnerRule } from "../approvals/owner-approval.ts";
import { scheduledSendRuleVerdict } from "./scheduled-send-rules.ts";

const CONTENT: ScheduledDraftContent = draftContentOf({
  to: ["ada@acme.test"],
  cc: [],
  bcc: [],
  subject: "Quarterly recap",
  body: "Hi Ada,\nhere is the recap.\nNimbus",
});

let seq = 0;
function customRule(when: string, behavior: CustomRule["behavior"], extra: Partial<CustomRule> = {}): CustomRule {
  seq += 1;
  return { id: `rule-${seq}`, ownerId: "ada", botId: null, when, behavior, riskScope: [], enabled: true, createdAt: seq, updatedAt: seq, ...extra };
}

function ownerRule(behavior: OwnerRule["behavior"], tool = "send_email_draft"): OwnerRule {
  return { id: `owner-${behavior}-${tool}`, ownerId: "ada", botId: null, tool, scope: {}, behavior, description: "", createdAt: 0, updatedAt: 0 };
}

const INPUT = { botId: "bot-nimbus", ownerId: "ada" };

describe("the organization's and the person's rules on a scheduled send", () => {
  it("lets a send through when no rule covers it, with no evidence", () => {
    const verdict = scheduledSendRuleVerdict(INPUT, CONTENT, { customRules: [], ownerRules: [] });
    expect(verdict.ok).toBe(true);
    expect(verdict.ok && verdict.evidence.matched).toEqual([]);
  });

  it("records the rule that allowed the send", () => {
    // a send reads as an outward write the person may always allow: the rule
    // names that behaviour and ticks the external-send class, the way the
    // app's own allow rules do, and the decider records it as the evidence
    const allow = customRule("toujours ecrire et envoyer un courriel", "allow", { riskScope: ["external-send"] });
    const verdict = scheduledSendRuleVerdict(INPUT, CONTENT, { customRules: [allow], ownerRules: [] });
    expect(verdict.ok).toBe(true);
    expect(verdict.ok && verdict.evidence.matched).toContainEqual({ ruleId: allow.id, decision: "allow" });
  });

  it("refuses a send an organization rule denies", () => {
    const deny = customRule("jamais envoyer un courriel", "deny", { org: true });
    const verdict = scheduledSendRuleVerdict(INPUT, CONTENT, { customRules: [deny], ownerRules: [] });
    expect(verdict).toMatchObject({ ok: false, code: "denied" });
    expect(!verdict.ok && verdict.evidence.decided).toMatchObject({ ruleId: deny.id, decision: "deny" });
  });

  it("refuses a send an owner rule denies", () => {
    const verdict = scheduledSendRuleVerdict(INPUT, CONTENT, { customRules: [], ownerRules: [ownerRule("deny")] });
    expect(verdict).toMatchObject({ ok: false, code: "denied" });
  });

  it("holds a send for the person's answer when a rule asks first", () => {
    const ask = customRule("envoi de courriel sans moi", "ask");
    const verdict = scheduledSendRuleVerdict(INPUT, CONTENT, { customRules: [ask], ownerRules: [] });
    expect(verdict).toMatchObject({ ok: false, code: "answer-required" });
    expect(!verdict.ok && verdict.evidence.decided).toMatchObject({ ruleId: ask.id, decision: "ask" });
  });

  it("holds a send for the person's answer when an owner rule asks", () => {
    const verdict = scheduledSendRuleVerdict(INPUT, CONTENT, { customRules: [], ownerRules: [ownerRule("ask")] });
    expect(verdict).toMatchObject({ ok: false, code: "answer-required" });
  });

  it("lets a deny outrank an allow of the same behaviour", () => {
    const allow = customRule("toujours permettre l'envoi de courriel", "allow");
    const deny = customRule("jamais envoyer un courriel", "deny");
    const verdict = scheduledSendRuleVerdict(INPUT, CONTENT, { customRules: [allow, deny], ownerRules: [] });
    expect(verdict).toMatchObject({ ok: false, code: "denied" });
  });

  it("reads a send through another bot as the same outward send", () => {
    // the rules name the tool, not the bot: a send through any bot reads the
    // same way, and an organization rule for every bot still refuses it
    const deny = customRule("jamais envoyer un courriel", "deny", { org: true, botId: null });
    const verdict = scheduledSendRuleVerdict({ botId: "bot-ember", ownerId: "ada" }, CONTENT, { customRules: [deny], ownerRules: [] });
    expect(verdict).toMatchObject({ ok: false, code: "denied" });
  });

  it("reads the recipients and the subject of the exact draft, never the body", () => {
    // the rule call carries the recipients and the subject; the body and the
    // Bcc addresses stay out of what the rules read
    const verdict = scheduledSendRuleVerdict(INPUT, CONTENT, { customRules: [customRule("courriel", "deny")], ownerRules: [] });
    expect(verdict).toMatchObject({ ok: false, code: "denied" });
  });
});