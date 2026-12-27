// What Always allow keeps on the card of a request that came by email, and what a rule kept in the app answers when the
// request comes from outside: by email, by text or from an application the person authorized (M-20261224-016,
// D-20261225-002). Each row is what the person kept, then what passes and what asks again.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { APPROVAL_EN } from "../../shared/approval-describe.ts";
import { createStrictCardRule } from "../index-leaves/strictCardRule.ts";
import { unprovenSourceOf } from "../messages/written-by.ts";
import type { CustomRule } from "../../shared/custom-rules.ts";
import { MAIL_SOURCE, mailToolRule, withMailTool, wordRulesOutside } from "./mail-rule.ts";
import { cardRuleCandidate, matchOwnerRule, normalizeRuleTool, ownerDecision, unprovenRuleCandidate, type OwnerRule, type RuleCall } from "./owner-approval.ts";
import { OwnerApprovalStore, type NewRule } from "./owner-approval-store.ts";
import { argumentsDigest } from "./unproven-rule.ts";

const dir = mkdtempSync(join(tmpdir(), "sagax-mail-rule-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ADA = "pr_ada", BOT = "bot-1";
const TEXT = unprovenSourceOf("+15145550101", "sms");
/** An application the person authorized (#9826). */
const APPLICATION = unprovenSourceOf("app-1", "application");
const WRITE = "mcp__parcels__write_file", DELETE = "mcp__parcels__delete_file";
const NOTE = { path: "docs/a.md", content: "a" };

const call = (tool: string, args: Record<string, unknown>, from?: string, botId = BOT): RuleCall =>
  ({ ownerId: ADA, botOwnerId: ADA, botId, tool, input: JSON.stringify(args), inputDigest: argumentsDigest(tool, args), ...(from ? { unprovenBy: from } : {}) });
type Extra = Partial<Parameters<typeof ownerDecision>[0]>;
/** As the server decides a request that came from there: at Ask, never by itself. */
const outside = (rules: OwnerRule[], tool: string, args: Record<string, unknown>, from = MAIL_SOURCE, extra: Extra = {}, botId = BOT) =>
  ownerDecision({ mode: "approval", rules, call: call(tool, args, from, botId), autonomyRefused: true, ...extra }).kind;
const own = (rules: OwnerRule[], tool: string, args: Record<string, unknown>, extra: Extra = {}) => ownerDecision({ mode: "approval", rules, call: call(tool, args), ...extra }).kind;

let files = 0;
/** Kept, then read back from the file as a server that starts again does. */
function kept(...rules: Array<Omit<NewRule, "ownerId" | "botId" | "behavior"> & Partial<NewRule>>): OwnerRule[] {
  const file = join(dir, `rules-${files += 1}.json`);
  const store = new OwnerApprovalStore(file);
  for (const rule of rules) store.add({ ownerId: ADA, botId: BOT, behavior: "allow", ...rule });
  return new OwnerApprovalStore(file).rulesOf(ADA);
}
const exact = (tool: string, args: Record<string, unknown>) => kept(unprovenRuleCandidate({ tool, input: JSON.stringify(args), inputDigest: argumentsDigest(tool, args) }, MAIL_SOURCE)!);
const wholeTool = (tool: string) => kept(mailToolRule(normalizeRuleTool(tool), tool));

describe("always for this request, by email", () => {
  const rules = exact(WRITE, NOTE);
  it("answers that very request, and no other one", () => {
    expect(outside(rules, WRITE, NOTE)).toBe("allow");
    expect(outside(rules, WRITE, { ...NOTE, content: "b" }), "other content").toBe("card");
    expect(outside(rules, WRITE, { ...NOTE, path: "docs/b.md" }), "another file").toBe("card");
    expect(outside(rules, WRITE, { ...NOTE, mode: "append" }), "one more argument").toBe("card");
    expect(outside(rules, "mcp__parcels__append_file", NOTE), "another tool").toBe("card");
    const command = exact("mcp__parcels__run_command", { command: "touch letters.txt" });
    expect(outside(command, "mcp__parcels__run_command", { command: "touch letters.txt" })).toBe("allow");
    expect(outside(command, "mcp__parcels__run_command", { command: "touch parcels.txt" }), "another command of that program").toBe("card");
  });
  it("answers no other turn: a text's, another bot's, the person's own, a routine's", () => {
    expect(outside(rules, WRITE, NOTE, TEXT)).toBe("card");
    expect(outside(rules, WRITE, NOTE, "unknown")).toBe("card");
    expect(outside(rules, WRITE, NOTE, MAIL_SOURCE, {}, "bot-2")).toBe("card");
    expect(own(rules, WRITE, NOTE)).toBe("card");
    expect(own(rules, WRITE, NOTE, { autonomyRefused: true })).toBe("card");
  });
});

describe("always for this tool, by email", () => {
  const rules = wholeTool(WRITE);
  it("answers every request of that tool, whatever it says, a delete and a held one included", () => {
    for (const args of [NOTE, { path: "docs/b.md", content: "b" }, {}]) expect(outside(rules, WRITE, args)).toBe("allow");
    expect(outside(rules, WRITE, NOTE, MAIL_SOURCE, { personMustAnswer: true })).toBe("allow");
    expect(outside(wholeTool(DELETE), DELETE, { path: "docs/a.md" })).toBe("allow");
    expect(ownerDecision({ mode: "approval", rules, call: { ownerId: ADA, botId: BOT, tool: WRITE, unprovenBy: MAIL_SOURCE }, autonomyRefused: true }).kind, "a request its engine does not tell whole").toBe("allow");
  });
  it("answers nothing else: another tool, another server's, another bot, another channel, any other turn", () => {
    expect(outside(rules, DELETE, NOTE)).toBe("card");
    expect(outside(rules, "mcp__letters__write_file", NOTE)).toBe("card");
    expect(outside(rules, "Write", NOTE)).toBe("card");
    expect(outside(rules, WRITE, NOTE, MAIL_SOURCE, {}, "bot-2")).toBe("card");
    expect(outside(rules, WRITE, NOTE, TEXT)).toBe("card");
    expect(outside(rules, WRITE, NOTE, "unknown")).toBe("card");
    expect(own(rules, WRITE, NOTE)).toBe("card");
    expect(own(rules, WRITE, NOTE, { autonomyRefused: true })).toBe("card");
    expect(outside([{ ...rules[0]!, scope: { call: "*", source: TEXT } }], WRITE, NOTE, TEXT), "no such rule for a text").toBe("card");
    expect(outside([{ ...rules[0]!, scope: { call: "*", source: TEXT } }], WRITE, NOTE)).toBe("card");
  });
  it("a Refuse or Ask first rule of the person's, and a security key, still come first", () => {
    const no = { tool: WRITE, scope: {}, description: "No" };
    expect(outside(kept(mailToolRule(normalizeRuleTool(WRITE), WRITE), { ...no, behavior: "deny" }), WRITE, NOTE)).toBe("deny");
    expect(outside(kept(mailToolRule(normalizeRuleTool(WRITE), WRITE), { ...no, behavior: "ask" }), WRITE, NOTE)).toBe("card");
    expect(outside(rules, WRITE, NOTE, MAIL_SOURCE, { stepUpRequired: true })).toBe("card");
  });
  it("is said in words, with the tool's own name when a server gives it", () => {
    expect(mailToolRule("parcels__write_file", WRITE).description).toBe("Change files in Parcels (write_file): every request of this tool that comes by email");
    expect(mailToolRule("confined:memory_update", "memory_update").description).toBe("Write in its memory: every request of this tool that comes by email");
    expect(APPROVAL_EN).toHaveProperty(["approval.rule.mailTool"]);
  });
});

describe("a rule kept in the app, for what comes from outside", () => {
  const rule = (more: Partial<NewRule> = {}, args: Record<string, unknown> = NOTE, tool = WRITE) => ({ ...cardRuleCandidate({ tool, input: JSON.stringify(args) }, {}), ...more });
  it.each([["an email", MAIL_SOURCE], ["a text", TEXT], ["an application the person authorized", APPLICATION]])("%s is answered by it only when it says so", (_what, from) => {
    expect(outside(kept(rule()), WRITE, NOTE, from), "off, as every rule kept before").toBe("card");
    const says = kept(rule({ outside: true }));
    expect(outside(says, WRITE, NOTE, from)).toBe("allow");
    expect(own(says, WRITE, NOTE), "and in the person's own turn as before").toBe("allow");
    expect(outside(says, WRITE, { ...NOTE, path: "docs/b.md" }, from), "what it does not cover in the app").toBe("card");
    expect(outside(says, DELETE, { path: "docs/a.md" }, from)).toBe("card");
    expect(outside(says, WRITE, NOTE, from, {}, "bot-2")).toBe("card");
    // a routine's or another bot's kept rule is one kept in the app too
    expect(outside(kept(rule({ from: "origin" })), WRITE, NOTE, from)).toBe("card");
    expect(outside(kept(rule({ from: "origin", outside: true })), WRITE, NOTE, from)).toBe("allow");
  });
  it("an application the person authorized is answered as an email or a text is: by a rule that says so, and by no other [D-20261225-002]", () => {
    // the setting off: its card each time, whatever kind of card the rule was kept on
    for (const more of [{}, { from: "origin" as const }, { from: "hold" as const }]) {
      expect(outside(kept(rule(more)), WRITE, NOTE, APPLICATION), JSON.stringify(more)).toBe("card");
      expect(outside(kept(rule(more)), WRITE, NOTE, APPLICATION, { personMustAnswer: true }), JSON.stringify(more)).toBe("card");
    }
    // the setting on: what the rule answers in the person's own turn, and no more
    const says = kept(rule({ outside: true }));
    expect(outside(says, WRITE, NOTE, APPLICATION)).toBe("allow");
    expect(outside(says, WRITE, { ...NOTE, path: "docs/b.md" }, APPLICATION), "what it does not cover in the app").toBe("card");
    expect(outside(says, DELETE, { path: "docs/a.md" }, APPLICATION), "another tool").toBe("card");
    expect(outside(says, WRITE, NOTE, APPLICATION, {}, "bot-2"), "another bot").toBe("card");
    expect(outside(says, WRITE, NOTE, APPLICATION, { personMustAnswer: true }), "a held card needs one kept on a held card").toBe("card");
    expect(outside(kept(rule({ from: "hold", outside: true })), WRITE, NOTE, APPLICATION, { personMustAnswer: true })).toBe("allow");
    expect(outside(says, WRITE, NOTE, APPLICATION, { crossPerson: true }), "someone else's place").toBe("card");
    // what refuses or asks first, and a security key, still come first
    const first = { tool: WRITE, scope: {}, description: "First" };
    expect(outside(kept(rule({ outside: true }), { ...first, behavior: "deny" }), WRITE, NOTE, APPLICATION)).toBe("deny");
    expect(outside(kept(rule({ outside: true }), { ...first, behavior: "ask" }), WRITE, NOTE, APPLICATION)).toBe("card");
    expect(outside(says, WRITE, NOTE, APPLICATION, { stepUpRequired: true })).toBe("card");
    // the Always allow kept on its own card still answers that very request from that application, and nothing else
    const itsOwn = kept(unprovenRuleCandidate({ tool: WRITE, input: JSON.stringify(NOTE), inputDigest: argumentsDigest(WRITE, NOTE) }, APPLICATION)!);
    expect(outside(itsOwn, WRITE, NOTE, APPLICATION)).toBe("allow");
    expect(outside(itsOwn, WRITE, { ...NOTE, content: "b" }, APPLICATION), "another request").toBe("card");
    expect(outside(itsOwn, WRITE, NOTE, unprovenSourceOf("app-2", "application")), "another application").toBe("card");
    expect(own(itsOwn, WRITE, NOTE), "the person's own turn").toBe("card");
  });
  it("answers there what it answers in the app, and no more", () => {
    const says = kept(rule({ outside: true }));
    expect(outside(says, WRITE, NOTE, MAIL_SOURCE, { personMustAnswer: true }), "a held card needs one kept on a held card").toBe("card");
    expect(outside(kept(rule({ from: "hold", outside: true })), WRITE, NOTE, MAIL_SOURCE, { personMustAnswer: true })).toBe("allow");
    expect(outside(says, WRITE, NOTE, MAIL_SOURCE, { crossPerson: true }), "someone else's place").toBe("card");
    expect(outside(kept({ tool: DELETE, scope: {}, description: "x", outside: true }), DELETE, { path: "docs/a.md" }), "a delete needs one made for it").toBe("card");
    expect(outside(says, WRITE, NOTE, MAIL_SOURCE, { stepUpRequired: true })).toBe("card");
  });
  it("saved again from a card, it keeps what the person said on it; refused, it says nothing any more", () => {
    const store = new OwnerApprovalStore(join(dir, "again.json"));
    const one = store.add({ ownerId: ADA, botId: BOT, behavior: "allow", ...rule() });
    expect(one).not.toHaveProperty("outside");
    expect(store.update(ADA, one.id, { outside: true })).toMatchObject({ outside: true });
    expect(store.add({ ownerId: ADA, botId: BOT, behavior: "allow", ...rule() })).toMatchObject({ id: one.id, outside: true });
    expect(store.update(ADA, one.id, { description: "Mine" })).toMatchObject({ outside: true });
    expect(store.update(ADA, one.id, { outside: false })).not.toHaveProperty("outside");
    store.update(ADA, one.id, { outside: true });
    expect(store.update(ADA, one.id, { behavior: "deny" })).not.toHaveProperty("outside");
    expect(store.update(ADA, one.id, { behavior: "allow" })).not.toHaveProperty("outside");
  });
});

it("an admin's rule on a member's bot answers there only when it says so, while its saver still holds the right", () => {
  const answers = (outsideTurn: string | false, more: Partial<OwnerRule>, qualifies = true) => createStrictCardRule(() => ({
    matchOwnerRule, threadActionClassContext: () => ({}), securityKeys: { required: () => [] }, strictRuleQualifies: () => qualifies,
    ownerApprovals: { adminRulesForBot: () => [{ id: "r", ownerId: "pr_admin", botId: BOT, tool: "Bash", scope: { program: "git", cwd: "/srv" }, behavior: "allow", from: "admin", description: "git", createdAt: 1, updatedAt: 1, ...more }] },
  }))({ id: BOT }, "t", { botId: BOT, tool: "Bash", input: JSON.stringify({ command: "git status" }), cwd: "/srv" }, "admin", { tool: "Bash", summary: "git status" }, outsideTurn)?.id;
  expect(answers(false, {})).toBe("r");
  for (const from of [MAIL_SOURCE, TEXT, APPLICATION]) {
    expect(answers(from, {}), from).toBeUndefined();
    expect(answers(from, { outside: true }), from).toBe("r");
    expect(answers(from, { outside: true }, false), from).toBeUndefined();
  }
});

it("the second choice is on an email's open card only", () => {
  const card = (source: string, more = {}) => ({ kind: "options", card: { tool: "update_profile", ownerRule: { tool: "sagax:profile", scope: { call: "x", source }, from: "unproven" }, ...more } });
  expect(withMailTool(card(MAIL_SOURCE), () => undefined).card).toMatchObject({ ownerRuleTool: { tool: "sagax:profile", scope: { call: "*", source: MAIL_SOURCE }, from: "unproven" } });
  for (const tool of [DELETE, "mcp__parcels__remove_file"]) {
    const deletion = card(MAIL_SOURCE, { tool });
    expect(withMailTool(deletion, () => undefined)).toBe(deletion);
  }
  for (const other of [card(TEXT), card(MAIL_SOURCE, { answered: "allow" }), { kind: "text" }]) expect(withMailTool(other, () => undefined)).toBe(other);
});

it("a rule in the person's words: an allow is read there only when it says so, whoever it names as starting the turn; what refuses or asks first, as ever", () => {
  const rule = (id: string, more: Partial<CustomRule>): CustomRule => ({ id, ownerId: ADA, botId: null, when: "x", behavior: "allow", riskScope: [], enabled: true, createdAt: 1, updatedAt: 1, ...more });
  const rules = [
    rule("allow", {}), rule("allow by a routine", { startedBy: "routine" }), rule("says so", { outside: true }), rule("says so, for the person", { outside: true, startedBy: "person" }),
    rule("deny", { behavior: "deny" }), rule("ask", { behavior: "ask" }), rule("deny a routine", { behavior: "deny", startedBy: "routine" }), rule("deny the person", { behavior: "deny", startedBy: "person" }),
  ];
  // whatever asks from outside, an email, a text or an application the person authorized [D-20261225-002]
  const read = wordRulesOutside(rules, "routine");
  expect(read.map(({ id }) => id)).toEqual(["says so", "says so, for the person", "deny", "ask", "deny a routine"]);
  expect(read.filter((one) => one.startedBy)).toEqual([]);
});
