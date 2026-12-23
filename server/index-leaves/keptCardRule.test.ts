// The rule that settles a card that is no engine's own call: a text's card is settled only by a rule kept for that very
// card from that same number, and such a rule settles no other (D-20261222-102).
import { expect, it } from "vitest";

import type { OwnerRule } from "../approvals/owner-approval.ts";
import { exactCandidate } from "../approvals/unproven-rule.ts";
import { createKeptCardRule } from "./keptCardRule.ts";

const bot = { id: "bot-1" } as never;
const MEETING = { tool: "sagax:meeting", scope: { provider: "meet" }, description: "Join meetings" };
const kept = (rule: Partial<OwnerRule> & typeof MEETING): OwnerRule => ({ id: "rule-1", ownerId: "pr_ada", botId: "bot-1", behavior: "allow", createdAt: 1, updatedAt: 1, ...rule });

function harness(rules: OwnerRule[], source: string | null, card?: Record<string, unknown>) {
  const { keptCardRule, exactRule } = createKeptCardRule(() => ({
    approvalOwnerId: () => "pr_ada", securityKeys: { required: () => [] }, ownerApprovals: { rulesOf: () => rules },
    botmailConfined: { asks: () => source !== null, unprovenBy: () => source },
    store: { messagesFor: () => (card ? [{ card }] : []), botByThread: () => undefined },
  }));
  return { settles: (candidate: Parameters<typeof keptCardRule>[2] = MEETING) => keptCardRule(bot, "t-1", candidate)?.id, exactRule };
}

it("an email's turn is settled by the person's own rule, as anywhere; a text's rule never answers it [D-20261222-067]", () => {
  const settles = (rule: OwnerRule) => createKeptCardRule(() => ({
    approvalOwnerId: () => "pr_ada", securityKeys: { required: () => [] }, ownerApprovals: { rulesOf: () => [rule] },
    botmailConfined: Object.assign(() => true, { asks: () => false, unprovenBy: () => null }),
    store: { messagesFor: () => [], botByThread: () => undefined },
  })).keptCardRule(bot, "t-1", MEETING)?.id;
  expect(settles(kept(MEETING))).toBe("rule-1");
  expect(settles(kept(exactCandidate(MEETING, { url: "a" }, "text-a")))).toBeUndefined();
});

it("an ordinary turn's card is settled by its own rule as ever, never by a text's", () => {
  expect(harness([kept(MEETING)], null).settles()).toBe("rule-1");
  expect(harness([kept(exactCandidate(MEETING, { url: "a" }, "text-a"))], null).settles()).toBeUndefined();
});

it("a text's card is settled by the rule kept for that card, never by one kept elsewhere", () => {
  const exact = exactCandidate(MEETING, { url: "a" }, "text-a");
  expect(harness([kept(MEETING)], "text-a").settles(), "no card of its own drawn").toBeUndefined();
  expect(harness([kept(MEETING), kept({ ...MEETING, from: "origin" })], "text-a", { ownerRule: exact }).settles()).toBeUndefined();
  expect(harness([kept(exact)], "text-a", { ownerRule: exact }).settles()).toBe("rule-1");
  expect(harness([kept(exact)], "text-a", { ownerRule: exact, answered: "deny" }).settles(), "a card already answered").toBeUndefined();
  expect(harness([kept(exact)], "text-a", { ownerRule: exactCandidate(MEETING, { url: "b" }, "text-a") }).settles(), "another meeting").toBeUndefined();
  expect(harness([kept(exact)], "text-b", { ownerRule: exactCandidate(MEETING, { url: "a" }, "text-b") }).settles(), "another number").toBeUndefined();
});

it("what a card offers is itself on an ordinary turn, and that very card on a text's", () => {
  expect(harness([], null).exactRule("t-1", MEETING, { url: "a" })).toBe(MEETING);
  expect(harness([], "text-a").exactRule("t-1", MEETING, { url: "a" })).toMatchObject({ from: "unproven", scope: { source: "text-a" } });
});
