// The three answers of the card of a request that came by email (M-20261224-016): what the server writes on it, and what
// each of the two Always allow saves.
import { describe, expect, it, vi } from "vitest";

import { MAIL_SOURCE } from "../approvals/mail-rule.ts";
import type { NewRule } from "../approvals/owner-approval-store.ts";
import { skillBatchDigest } from "../skills/skill-batch.ts";
import { createBotmailConfined } from "./botmailConfined.ts";
import { createSaveOwnerRuleFromCard } from "./saveOwnerRuleFromCard.ts";

const PROFILE = { tool: "sagax:profile", scope: { target: "bot-2", fields: "title" }, description: "Change title of Alpha" };
const drawn = (title: string, ownerRule: Record<string, unknown> = PROFILE) => ({ id: "m", role: "bot", kind: "options", at: 5, card: { title: "Change?", requestId: title, tool: "update_profile", options: ["Allow", "Deny"], ownerRule, ownerRuleFolder: { tool: "x", scope: {}, description: "x" }, profileRequest: { changes: { title } } } as Record<string, any> });

/** A conversation an email's run works in, or an ordinary one. */
function conversation(mail: boolean, messages: Array<Record<string, unknown>> = []) {
  return createBotmailConfined(() => ({
    routines: { activeRunsForThread: (threadId: string) => (mail && threadId === "t" ? [{ id: "run", threadId, confined: true }] : []) },
    store: { messagesFor: () => messages, activePath: () => messages, botByThread: () => undefined, taskByThread: () => undefined },
  }));
}

describe("what the card offers", () => {
  it("in an email's turn: that very request, then its whole tool by email, and nothing wider", () => {
    const { mark } = conversation(true);
    const [one, again, two] = ["Parcels", "Parcels", "Letters"].map((title) => mark("t", drawn(title)).card);
    expect(one.ownerRule).toMatchObject({ tool: "sagax:profile", from: "unproven", scope: { source: MAIL_SOURCE }, description: expect.stringContaining("this exact request only") });
    expect(one.ownerRuleTool).toMatchObject({ tool: "sagax:profile", from: "unproven", scope: { call: "*", source: MAIL_SOURCE } });
    expect(one).not.toHaveProperty("ownerRuleFolder");
    expect(again.ownerRule.scope).toEqual(one.ownerRule.scope);
    expect(two.ownerRule.scope).not.toEqual(one.ownerRule.scope);
  });

  it("in an ordinary turn: as before; and a card already drawn there stays as it is while an email's work goes on beside it", () => {
    const { mark } = conversation(false);
    const card = drawn("Parcels");
    expect(mark("t", card).card).toEqual(card.card);
    const { mark: beside } = conversation(true);
    expect(beside("t", { ...card, card: { ...card.card, reviewing: true } }, card).card).toEqual({ ...card.card, reviewing: true });
    // the email's own card, written again
    const its = { ...card, confinedTurn: true };
    expect(beside("t", its, its).card.ownerRule).toMatchObject({ from: "unproven" });
  });

  it("a skill is told apart by its content, not by when it was proposed", () => {
    const { mark } = conversation(true);
    const scope = { action: "create", skill: "parcels", content: "a" };
    const of = (stagedId: string, content = "a") => mark("t", drawn(stagedId, { tool: "sagax:skill", scope: { ...scope, content }, description: "x" })).card.ownerRule.scope;
    expect(of("one")).toEqual(of("two"));
    expect(of("one", "b")).not.toEqual(of("one"));
    // what the bot learned by itself says no content in its rule: the card's is read
    const learned = (title: string) => mark("t", drawn(title, { tool: "sagax:skill", scope: { action: "create", source: "review" }, description: "x" })).card.ownerRule.scope;
    expect(learned("Parcels")).not.toEqual(learned("Letters"));
  });
});

describe("what each Always allow saves", () => {
  function saves(card: Record<string, unknown>, ruleScope?: string, rule = "allow", reviewed?: string) {
    const kept: NewRule[] = [];
    const add = (input: NewRule) => { kept.push(input); return { ...input, id: `rule-${kept.length}` }; };
    const patchMessage = vi.fn();
    const refused = createSaveOwnerRuleFromCard(() => ({
      store: { messagesFor: () => [{ id: "m", card }], patchMessage }, botForApproval: () => ({ id: "bot-1" }), ruleManager: () => "ada", cardAnswererId: () => "ada",
      alwaysDenyOffered: () => true, ownerApprovals: { add, addMany: (inputs: NewRule[]) => inputs.map(add) }, orgAudit: vi.fn(), orgAuditActor: vi.fn(), auditBotTarget: vi.fn(),
    }))({}, "t", card.requestId, rule, rule, ruleScope, reviewed);
    return { refused, kept, saved: patchMessage.mock.calls[0]?.[2].card.ruleSaved };
  }
  const { mark } = conversation(true);
  const { card } = mark("t", drawn("Parcels"));

  it("that request, or its whole tool, for that bot", () => {
    expect(saves(card)).toMatchObject({ refused: null, kept: [{ botId: "bot-1", ...card.ownerRule }] });
    expect(saves(card, "tool")).toMatchObject({ refused: null, kept: [{ botId: "bot-1", tool: "sagax:profile", scope: { call: "*", source: MAIL_SOURCE }, from: "unproven" }], saved: { description: card.ownerRuleTool.description } });
  });

  it("the whole tool only where the card said it, and only to allow", () => {
    expect(saves({ requestId: "r", ownerRule: PROFILE }, "tool")).toMatchObject({ refused: { status: 409 }, kept: [] });
    expect(saves(card, "tool", "deny")).toMatchObject({ refused: { status: 409 }, kept: [] });
    expect(saves(card, "everything")).toMatchObject({ refused: { status: 400 }, kept: [] });
    // a request its engine did not tell whole: the tool alone is offered
    const { ownerRule: _rule, ...tool } = card;
    expect(saves(tool, "tool").kept).toHaveLength(1);
    expect(saves(tool)).toMatchObject({ refused: { status: 409 }, kept: [] });
  });

  it("several skills at once: each with its exact content, or every skill", () => {
    const batch = ["parcels", "letters"].map((name) => ({ name, action: "create", sha256: "a".repeat(64), stagedId: name }));
    const skills = mark("t", drawn("s", { tool: "sagax:skill", scope: { batch: skillBatchDigest(batch) }, description: "x" })).card;
    const review = { ...skills, skillRequest: { batch: batch.map((item) => ({ ...item, preview: "" })) } };
    expect(saves(review).refused, "not read whole").toMatchObject({ status: 409 });
    expect(saves(review, "tool").refused).toMatchObject({ status: 409 });
  });
});
