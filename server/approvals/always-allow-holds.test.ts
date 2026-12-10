import { afterEach, describe, expect, it } from "vitest";

import { setOrgApprovalPolicySource } from "../rules/custom-rules-org.ts";
import { alwaysAllowHolds, askRuleReplacedBy } from "./always-allow-holds.ts";

afterEach(() => setOrgApprovalPolicySource(null));

// [M-20261204-039] the one verdict every surface reads from the card
describe("alwaysAllowHolds", () => {
  it.each([
    ["no rule in words, no organization switch", { customDecision: { kind: "none" } }, true, true],
    ["a rule in words that allows", { customDecision: { kind: "allow" } }, true, true],
    ["a rule in words that asks first (the organization's or the person's own)", { customDecision: { kind: "ask" } }, true, false],
    ["the organization's switch off", { customDecision: { kind: "none" } }, false, false],
    ["the organization's switch off, in the person's own sandbox", { customDecision: { kind: "none" }, ownSandbox: true }, false, true],
    ["the person's own structured ask rule (ownerDecision ask-rule)", { customDecision: { kind: "none" }, ownerAsk: true }, true, false],
    ["the person's own structured ask rule, in their own sandbox, still asks", { customDecision: { kind: "none" }, ownerAsk: true, ownSandbox: true }, true, false],
    ["no structured ask rule", { customDecision: { kind: "none" }, ownerAsk: false }, true, true],
    ["an ask rule in the person's own sandbox still asks", { customDecision: { kind: "ask" }, ownSandbox: true }, true, false],
  ])("%s", (_name, input, switchOn, holds) => {
    setOrgApprovalPolicySource(() => ({ alwaysAllow: switchOn }));
    expect(alwaysAllowHolds(input)).toBe(holds);
  });
});

// the matched ask rule is withheld only when the saved allow would not replace it
describe("askRuleReplacedBy", () => {
  const ask = { id: "r1" };
  const store = (found: { id: string } | undefined) => ({ matchingRule: (input: any) => { seen.push(input); return found; } });
  const seen: any[] = [];
  it("offered when the store's matchingRule returns the ask rule (same bot, tool, scope)", () => {
    expect(askRuleReplacedBy(store(ask), ask, "me", "bot1", { tool: "t", scope: { a: "1" } })).toBe(true);
    expect(seen.at(-1)).toMatchObject({ ownerId: "me", botId: "bot1", tool: "t", behavior: "allow" });
  });
  it("withheld when the identity differs (a person-wide ask rule: no match)", () => {
    expect(askRuleReplacedBy(store(undefined), ask, "me", "bot1", { tool: "t", scope: {} })).toBe(false);
    expect(askRuleReplacedBy(store({ id: "other" }), ask, "me", "bot1", { tool: "t", scope: {} })).toBe(false);
  });
  it("withheld with no candidate; sagax_settings with no target saves person-wide", () => {
    expect(askRuleReplacedBy(store(ask), ask, "me", "bot1", undefined)).toBe(false);
    askRuleReplacedBy(store(ask), ask, "me", "bot1", { tool: "sagax_settings", scope: {} });
    expect(seen.at(-1).botId).toBeNull();
  });
});
