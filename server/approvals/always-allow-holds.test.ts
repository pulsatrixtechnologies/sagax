import { afterEach, describe, expect, it } from "vitest";

import { setOrgApprovalPolicySource } from "../rules/custom-rules-org.ts";
import { alwaysAllowHolds } from "./always-allow-holds.ts";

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
