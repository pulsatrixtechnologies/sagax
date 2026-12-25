// The rule that settles a card that is no engine's own call: a text's card is settled only by a rule kept for that very
// card from that same number, and such a rule settles no other (D-20261222-102).
import { expect, it } from "vitest";

import type { OwnerRule } from "../approvals/owner-approval.ts";
import { MAIL_SOURCE, mailToolRule } from "../approvals/mail-rule.ts";
import { exactCandidate } from "../approvals/unproven-rule.ts";
import { unprovenSourceOf } from "../messages/written-by.ts";
import { skillBatchRule, skillRuleCandidate } from "../skills/skill-batch.ts";
import { createBotActs } from "./botActs.ts";
import { createKeptCardRule } from "./keptCardRule.ts";

const bot = { id: "bot-1" } as never;
const MEETING = { tool: "sagax:meeting", scope: { provider: "meet" }, description: "Join meetings" };
const kept = (rule: Partial<OwnerRule> & Pick<OwnerRule, "tool" | "scope" | "description">): OwnerRule => ({ id: "rule-1", ownerId: "pr_ada", botId: "bot-1", behavior: "allow", createdAt: 1, updatedAt: 1, ...rule });
/** An application the person authorized (#9826). */
const APPLICATION = unprovenSourceOf("app-1", "application");

function harness(rules: OwnerRule[], source: string | null, card?: Record<string, unknown>) {
  const { keptCardRule, exactRule } = createKeptCardRule(() => ({
    approvalOwnerId: () => "pr_ada", securityKeys: { required: () => [] }, ownerApprovals: { rulesOf: () => rules },
    botmailConfined: { askedBy: () => source },
    store: { messagesFor: () => (card ? [{ card }] : []), botByThread: () => undefined },
  }));
  return { settles: (candidate: Parameters<typeof keptCardRule>[2] = MEETING) => keptCardRule(bot, "t-1", candidate)?.id, exactRule };
}

it.each([["an email", MAIL_SOURCE], ["a text", "text-a"]])("%s's proposal is settled by a rule kept in the app only when that rule says so [M-20261224-016]", (_what, source) => {
  const exact = exactCandidate(MEETING, { url: "a" }, source);
  for (const card of [undefined, { ownerRule: exact }]) {
    expect(harness([kept(MEETING)], source, card).settles()).toBeUndefined();
    expect(harness([kept({ ...MEETING, outside: true })], source, card).settles()).toBe("rule-1");
    expect(harness([kept({ ...MEETING, scope: { provider: "teams" }, outside: true })], source, card).settles(), "one for something else").toBeUndefined();
  }
  // asked with the card's own candidate, already narrowed to that request
  const { exactRule, settles } = harness([kept({ ...MEETING, outside: true })], source);
  expect(settles(exactRule("t-1", MEETING, { url: "a" }))).toBe("rule-1");
  expect(harness([kept(MEETING)], source).settles(exactRule("t-1", MEETING, { url: "a" }))).toBeUndefined();
});

it("an application's proposal is never settled by a rule kept in the app, whatever that rule says; by the one kept for that very card, as ever (#9826)", () => {
  const exact = exactCandidate(MEETING, { url: "a" }, APPLICATION);
  for (const card of [undefined, { ownerRule: exact }]) {
    expect(harness([kept(MEETING)], APPLICATION, card).settles()).toBeUndefined();
    expect(harness([kept({ ...MEETING, outside: true })], APPLICATION, card).settles()).toBeUndefined();
  }
  const { exactRule, settles } = harness([kept({ ...MEETING, outside: true })], APPLICATION);
  expect(settles(exactRule("t-1", MEETING, { url: "a" }))).toBeUndefined();
  expect(harness([kept({ ...MEETING, outside: true }), { ...kept(exact), id: "its-own" }], APPLICATION, { ownerRule: exact }).settles()).toBe("its-own");
  expect(harness([{ ...kept(exact), id: "its-own" }], unprovenSourceOf("app-2", "application"), { ownerRule: exactCandidate(MEETING, { url: "a" }, unprovenSourceOf("app-2", "application")) }).settles(), "another application").toBeUndefined();
});

it("an email's card is settled by the rule kept for its whole tool too, whatever it proposes, and no text's nor ordinary one", () => {
  const whole = kept(mailToolRule(MEETING.tool));
  const card = (source: string) => ({ ownerRule: exactCandidate(MEETING, { url: "b" }, source) });
  expect(harness([whole], MAIL_SOURCE, card(MAIL_SOURCE)).settles()).toBe("rule-1");
  expect(harness([whole], "text-a", card("text-a")).settles()).toBeUndefined();
  expect(harness([whole], null).settles()).toBeUndefined();
  expect(harness([{ ...whole, tool: "sagax:profile" }], MAIL_SOURCE, card(MAIL_SOURCE)).settles()).toBeUndefined();
  expect(harness([{ ...whole, botId: "bot-2" }], MAIL_SOURCE, card(MAIL_SOURCE)).settles()).toBeUndefined();
});

it.each([MAIL_SOURCE, "text-a"])("a skill is settled before any card, by its exact content (%s)", (source) => {
  const parcels = { name: "parcels", action: "create" as const, sha256: "a".repeat(64) };
  const [skill, changed] = [skillRuleCandidate(parcels), skillRuleCandidate({ ...parcels, sha256: "b".repeat(64) })];
  const rules = [kept(exactCandidate(skill, null, source))];
  expect(harness(rules, source).settles(skill)).toBe("rule-1");
  expect(harness(rules, source).settles(changed)).toBeUndefined();
  expect(harness(rules, source).settles(skillBatchRule([parcels])), "several at once").toBeUndefined();
  expect(harness(rules, null).settles(skill)).toBeUndefined();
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

it("a setting an email or a text asks for is settled by a rule kept in the app only when that rule says so; an ordinary turn's by any [M-20261224-016]", () => {
  const SETTING = { tool: "sagax_settings", scope: { setting: "bot.title" }, description: "Its title" };
  const settles = (rules: OwnerRule[], from: string | null, candidate: Record<string, unknown> = SETTING) => {
    let acts: any;
    const host = {
      ownerApprovals: { rulesOf: () => rules }, securityKeys: { required: () => [] }, STEP_UP_CLASSES: [], localPrincipalId: () => "pr_ada", botmailConfined: { asks: () => from !== null, unprovenBy: () => from },
      // the service is not built: what it is given to decide with is read
      get botActService() { return undefined; }, set botActService(_service: unknown) { /* kept by the test */ },
    };
    createBotActs(() => new Proxy(host, { get: (target, key) => (key in target ? (target as any)[key] : () => undefined) }), (deps) => { acts = deps; return {} as never; })();
    const rule = acts.actRule({ person: "pr_ada", botId: "bot-1", threadId: "t-1", candidate, classes: [] });
    // only a rule kept on the card of that very request is their yes to it (bots/bot-act.ts)
    expect(rule?.wider, "said of the rule that answers").toBe(rule && rules[0]!.from !== "unproven" ? true : undefined);
    return rule?.id;
  };
  const exact = exactCandidate(SETTING, { value: "Planner" }, "text-a");
  for (const candidate of [SETTING, exact]) {
    expect(settles([kept(SETTING)], "text-a", candidate)).toBeUndefined();
    expect(settles([kept({ ...SETTING, outside: true })], "text-a", candidate)).toBe("rule-1");
  }
  expect(settles([kept(exact)], "text-a", exact)).toBe("rule-1");
  expect(settles([kept(SETTING)], null)).toBe("rule-1");
  // an application the person authorized: only the rule kept for that very request from it (#9826)
  const asked = exactCandidate(SETTING, { value: "Planner" }, APPLICATION);
  for (const candidate of [SETTING, asked]) expect(settles([kept({ ...SETTING, outside: true })], APPLICATION, candidate)).toBeUndefined();
  expect(settles([kept(asked)], APPLICATION, asked)).toBe("rule-1");
});
