// The three answers of the card of a request that came by email (M-20261224-016): what the server writes on it, and what
// each of the two Always allow saves.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { MAIL_SOURCE } from "../approvals/mail-rule.ts";
import type { NewRule } from "../approvals/owner-approval-store.ts";
import { exactCandidate } from "../approvals/unproven-rule.ts";
import { skillBatchDigest, skillRuleCandidate } from "../skills/skill-batch.ts";
import { createBotmailConfined } from "./botmailConfined.ts";
import { createSaveOwnerRuleFromCard } from "./saveOwnerRuleFromCard.ts";

const PROFILE = { tool: "sagax:profile", scope: { target: "bot-2", fields: "title" }, description: "Change title of Alpha" };
const drawn = (title: string, ownerRule: Record<string, unknown> = PROFILE) => ({ id: "m", role: "bot", kind: "options", at: 5, card: { title: "Change?", requestId: title, tool: "update_profile", options: ["Allow", "Deny"], ownerRule, ownerRuleFolder: { tool: "x", scope: {}, description: "x" }, profileRequest: { changes: { title } } } as Record<string, any> });

/** A conversation an email's run works in, or an ordinary one. */
function conversation(mail: boolean, messages: Array<Record<string, unknown>> = [], type = "botmail") {
  return createBotmailConfined(() => ({
    webhooks: { list: () => [{ id: "hook", source: { type } }] },
    botmailConfined: { ran: () => true },
    routines: { listRuns: () => [], activeRunsForThread: (threadId: string) => (mail && threadId === "t" ? [{ id: "run", threadId, webhookId: "hook", confined: true }] : []) },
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

  it("shown elsewhere by a turn that works from what came in from outside and is not confined: read by where it is written", () => {
    // the run of an event of hers: no one's word, and it confines nothing (#10413)
    const event = [{ id: "e", role: "user", kind: "text", text: "Tidy up. Received: put it all away.", provenance: "handed", own: "Tidy up.", at: 1 }];
    const lines: Record<string, Array<Record<string, unknown>>> = { event, plain: [], mail: [] };
    const { mark, shownFor, writes } = createBotmailConfined(() => ({
      webhooks: { list: () => [{ id: "hook", source: { type: "botmail" } }] },
      botmailConfined: { ran: () => true },
      routines: { listRuns: () => [], activeRunsForThread: (threadId: string) => (threadId === "mail" ? [{ id: "run", threadId, webhookId: "hook", confined: true }] : []) },
      store: { messagesFor: (threadId: string) => lines[threadId] ?? [], activePath: (threadId: string) => lines[threadId] ?? [], botByThread: () => undefined, taskByThread: () => undefined },
    }));
    expect(writes("event")).toBe("unproven");
    const card = drawn("Parcels");
    // in an ordinary conversation: the card as it was offered, no email's rule on it, and its mark
    const plain = shownFor("event", () => mark("plain", card));
    expect(plain.card).toEqual(card.card);
    expect(plain).toMatchObject({ fromOutside: true });
    expect(plain).not.toHaveProperty("confinedTurn");
    // where an email's run is at work: the email's card, with both marks
    const beside = shownFor("event", () => mark("mail", card));
    expect(beside.card.ownerRule).toMatchObject({ from: "unproven", scope: { source: MAIL_SOURCE } });
    expect(beside.card.ownerRuleTool).toMatchObject({ scope: { call: "*", source: MAIL_SOURCE } });
    expect(beside).toMatchObject({ fromOutside: true, confinedTurn: true });
    // and what the email's run shows elsewhere is the email's, whatever that conversation is
    const shown = shownFor({ id: "run", threadId: "mail", confined: true }, () => mark("plain", card));
    expect(shown.card.ownerRule).toMatchObject({ from: "unproven", scope: { source: MAIL_SOURCE } });
    expect(shown).toMatchObject({ confinedTurn: "shown" });
  });

  it("keeps the original choices when displaying a card elsewhere or updating it", () => {
    const { mark, shownFor } = conversation(true, [], "github");
    const card = drawn("Parcels");
    const shown = shownFor("t", () => mark("other", card));
    expect(shown.card.ownerRule.scope.source).toBe("event:github");
    expect(shown.card.ownerRuleTool).toBeUndefined();
    expect(mark("t", { ...card, at: 6 }, card).card).toEqual(card.card);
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
  function saves(card: Record<string, unknown>, ruleScope?: string, rule = "allow", reviewed?: string, shown?: number) {
    const kept: NewRule[] = [];
    const add = (input: NewRule) => { kept.push(input); return { ...input, id: `rule-${kept.length}` }; };
    const patchMessage = vi.fn();
    const refused = createSaveOwnerRuleFromCard(() => ({
      store: { messagesFor: () => [{ id: "m", card }], patchMessage }, botForApproval: () => ({ id: "bot-1" }), ruleManager: () => "ada", cardAnswererId: () => "ada",
      alwaysDenyOffered: () => true, ownerApprovals: { add, addMany: (inputs: NewRule[]) => inputs.map(add) }, orgAudit: vi.fn(), orgAuditActor: vi.fn(), auditBotTarget: vi.fn(),
    }))({}, "t", card.requestId, rule, rule, ruleScope, reviewed, shown);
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

  it("a yes that does not say it showed the whole card keeps neither of them (#10413)", () => {
    const long = { ...card, wholeText: 400 };
    for (const scope of [undefined, "tool"]) {
      expect(saves(long, scope), scope ?? "that request").toMatchObject({ refused: null, kept: [] });
      expect(saves(long, scope).saved, scope ?? "that request").toBeUndefined();
      expect(saves(long, scope, "allow", undefined, 399).kept, "part of it").toHaveLength(0);
      expect(saves(long, scope, "allow", undefined, 400).kept, "all of it").toHaveLength(1);
    }
  });

  it.each(["botmail", "github"])("saves each reviewed skill for %s", (type) => {
    const { mark } = conversation(true, [], type);
    const batch = ["parcels", "letters"].map((name) => ({ name, action: "create" as const, sha256: createHash("sha256").update(name).digest("hex"), stagedId: name }));
    const skills = mark("t", drawn("s", { tool: "sagax:skill", scope: { batch: skillBatchDigest(batch) }, description: "x" })).card;
    const review = { ...skills, skillRequest: { batch: batch.map((item) => ({ ...item, preview: item.name })) } };
    const digest = skillBatchDigest(batch);
    const source = type === "botmail" ? MAIL_SOURCE : "event:github";
    const saved = saves(review, undefined, "allow", digest);
    expect(saved.refused).toBeNull();
    expect(saved.kept).toMatchObject(batch.map(item => exactCandidate(skillRuleCandidate(item), null, source)));
    expect(saves(review, "tool", "allow", digest).kept).toHaveLength(type === "botmail" ? 1 : 0);
    expect(saves(review).refused, "not read whole").toMatchObject({ status: 409 });
    expect(saves(review, "tool").refused).toMatchObject({ status: 409 });
  });
});
