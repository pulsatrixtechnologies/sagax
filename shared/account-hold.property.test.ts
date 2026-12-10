// #6173, family "the next model after a refusal": which hold covers which
// model. accountHoldKind names the reason of a refusal text, accountHoldsFrom
// turns the preview's exclusions and the remembered refusals into marks, and
// holdForModel picks the mark that covers one model of one account. These
// properties check the rules the past fixes protect on generated inputs:
// the kind is one of the five or null, a usage limit is never a hold, no
// account or mark is invented, a whole-account hold beats a one-model hold,
// and two accounts are never confused.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { accountHoldKind, accountHoldsFrom, holdForModel, type AccountHoldMark } from "./account-hold.ts";

const ACCOUNTS = ["acct-a", "acct-b", "acct-c"] as const;
const MODELS = ["m1", "m2"] as const;
const KINDS = ["refused", "reconnect", "credentials", "other"] as const;
const CAUSES = ["credits", "usage_limit", "signed_out"] as const;
const HOLD_KINDS = ["subscription", "key", "credits", "disconnected", "refused"] as const;

// Text fragments an engine refusal may carry. A usage-limit sentence is here
// too: the rules must not read one as an account that has to be reconnected.
const FRAGMENTS = [
  "", " ", "…", "\n", "‮", "\uFFFD", "\uFFFD", "😀", "𝄞",
  "Your account is out of credits.",
  "Payment required.",
  "This account has reached its usage limit. Wait for it to reset.",
  "Your weekly limit was reached.",
  "This model runs on extra usage for your account, and those credits are used up.",
  "Your organization has disabled Claude subscription access.",
  "The API key was rejected.",
  "The API key is missing.",
  "Claude Code is not signed in.",
  "Authentication required.",
  "HTTP 403 forbidden for this account.",
  "Status 401 unauthorized.",
  "Network timeout, please retry.",
  "a".repeat(300),
] as const;

const accountArb = fc.constantFrom(...ACCOUNTS);
const modelArb = fc.constantFrom(...MODELS);
const kindArb = fc.constantFrom(...KINDS);
const causeArb = fc.constantFrom(...CAUSES);
const fragmentArb = fc.constantFrom(...FRAGMENTS);

function noiseAround(text: string, prefix: string, suffix: string): string {
  return prefix + text + suffix;
}

describe("accountHoldKind on generated text", () => {
  it("never throws and answers null or one of the five kinds", () => {
    fc.assert(fc.property(fragmentArb, (text) => {
      const kind = accountHoldKind(text);
      expect(kind === null || HOLD_KINDS.includes(kind as (typeof HOLD_KINDS)[number]), JSON.stringify(text)).toBe(true);
    }), { numRuns: 200 });
    fc.assert(fc.property(fc.oneof(fc.string(), fc.string({ unit: "grapheme" }), fc.constantFrom(undefined, null)), (text) => {
      const kind = accountHoldKind(text);
      expect(kind === null || HOLD_KINDS.includes(kind as (typeof HOLD_KINDS)[number]), JSON.stringify(text)).toBe(true);
    }), { numRuns: 300 });
    fc.assert(fc.property(fc.string({ minLength: 500, maxLength: 1500 }), (text) => {
      const kind = accountHoldKind(text);
      expect(kind === null || HOLD_KINDS.includes(kind as (typeof HOLD_KINDS)[number]), text.slice(0, 40)).toBe(true);
    }), { numRuns: 50 });
  });

  it("keeps a usage limit null, with any noise around it", () => {
    const usage = FRAGMENTS.filter((fragment) => /usage limit|weekly limit|extra usage/i.test(fragment));
    expect(usage.length).toBeGreaterThan(0);
    const quiet = FRAGMENTS.filter((fragment) => accountHoldKind(fragment) === null);
    expect(quiet.length).toBeGreaterThan(0);
    const prefixArb = fc.constantFrom(...quiet);
    const suffixArb = fc.constantFrom(...quiet);
    fc.assert(fc.property(fc.constantFrom(...usage), prefixArb, suffixArb, (text, prefix, suffix) => {
      expect(accountHoldKind(text), JSON.stringify(text)).toBeNull();
      expect(accountHoldKind(noiseAround(text, prefix, suffix)), JSON.stringify(noiseAround(text, prefix, suffix))).toBeNull();
    }), { numRuns: 200 });
  });

  it("reads each known refusal sentence as its kind", () => {
    const readings: Array<[string, (typeof HOLD_KINDS)[number] | null]> = [
      ["Your account is out of credits.", "credits"],
      ["Payment required.", "credits"],
      ["This account has reached its usage limit. Wait for it to reset.", null],
      ["Your organization has disabled Claude subscription access.", "subscription"],
      ["The API key was rejected.", "key"],
      ["Claude Code is not signed in.", "disconnected"],
      ["HTTP 403 forbidden for this account.", "refused"],
    ];
    for (const [sentence, kind] of readings) {
      expect(accountHoldKind(sentence), sentence).toBe(kind);
      expect(accountHoldKind(noiseAround(sentence, "…", "‮")), sentence).toBe(kind);
    }
  });
});

describe("accountHoldsFrom on generated inputs", () => {
  const excludedArb = fc.array(fc.record({
    instanceId: accountArb,
    model: fc.option(modelArb, { nil: undefined }),
    reason: kindArb,
    engineLabel: fc.option(fc.constantFrom("Engine A", "Engine B"), { nil: undefined }),
    modelLabel: fc.option(fc.constantFrom("Model One", "Model Two"), { nil: undefined }),
  }), { maxLength: 6 });
  const refusalsArb = fc.array(fc.record({
    engine: accountArb,
    cause: causeArb,
  }), { maxLength: 6 });
  const stillOfferedArb = fc.option(fc.subarray(accountArb, { minLength: 0, maxLength: ACCOUNTS.length }), { nil: undefined });

  it("never marks two times the same account and model pair, in a stable order", () => {
    fc.assert(fc.property(excludedArb, refusalsArb, stillOfferedArb, (excluded, refusals, stillOffered) => {
      const holds = accountHoldsFrom({ excluded, refusals, stillOffered: stillOffered ? new Set(stillOffered) : undefined });
      const seen = new Set<string>();
      for (const hold of holds) {
        const key = hold.instanceId + "\0" + (hold.model ?? "");
        expect(seen.has(key), JSON.stringify(holds)).toBe(false);
        seen.add(key);
      }
      const again = accountHoldsFrom({ excluded, refusals, stillOffered: stillOffered ? new Set(stillOffered) : undefined });
      expect(again, JSON.stringify(again)).toEqual(holds);
    }), { numRuns: 300 });
  });

  it("invents no account that the inputs do not name", () => {
    fc.assert(fc.property(excludedArb, refusalsArb, stillOfferedArb, (excluded, refusals, stillOffered) => {
      const named = new Set<string>([...excluded.map((row) => row.instanceId), ...refusals.map((row) => row.engine)]);
      const holds = accountHoldsFrom({ excluded, refusals, stillOffered: stillOffered ? new Set(stillOffered) : undefined });
      for (const hold of holds) expect(named.has(hold.instanceId), JSON.stringify(hold)).toBe(true);
      expect(holds.map((hold) => hold.kind).every((kind) => HOLD_KINDS.includes(kind as (typeof HOLD_KINDS)[number]))).toBe(true);
    }), { numRuns: 300 });
  });

  it("ignores every usage_limit line and every unknown exclusion reason", () => {
    fc.assert(fc.property(accountArb, modelArb, (instanceId, model) => {
      const fromLimit = accountHoldsFrom({
        excluded: [{ instanceId, model, reason: "other" }, { instanceId, model, reason: "limit" }, { instanceId, model, reason: "policy" }],
        refusals: [{ engine: instanceId, cause: "usage_limit" }],
      });
      expect(fromLimit, JSON.stringify(fromLimit)).toEqual([]);
      // The same input without the usage lines names nothing.
      const known = accountHoldsFrom({ excluded: [{ instanceId, model, reason: "reconnect" }], refusals: [] });
      expect(known.map((hold) => hold.kind)).toEqual(["disconnected"]);
    }), { numRuns: 100 });
  });
});

describe("holdForModel on generated holds", () => {
  const markArb: fc.Arbitrary<AccountHoldMark> = fc.record({
    instanceId: accountArb,
    kind: fc.constantFrom(...HOLD_KINDS),
    model: fc.option(modelArb, { nil: undefined }),
  });
  const holdsArb = fc.array(markArb, { maxLength: 6 });

  it("lets a whole-account hold win over a one-model hold of the same account", () => {
    fc.assert(fc.property(accountArb, modelArb, holdsArb, fc.constantFrom(...HOLD_KINDS), (instanceId, model, others, wideKind) => {
      const wide: AccountHoldMark = { instanceId, kind: wideKind };
      const modelHold: AccountHoldMark = { instanceId, model, kind: "key" };
      const holds = [modelHold, wide, ...others.filter((hold) => hold.instanceId !== instanceId)];
      expect(holdForModel(holds, instanceId, model), JSON.stringify(holds)).toBe(wide);
      expect(holdForModel(holds, instanceId, undefined), JSON.stringify(holds)).toBe(wide);
      // Reversed order: the wide hold still wins.
      expect(holdForModel([wide, modelHold, ...others.filter((hold) => hold.instanceId !== instanceId)], instanceId, model)).toBe(wide);
    }), { numRuns: 200 });
  });

  it("answers null for an account without a hold, and never another account's hold", () => {
    fc.assert(fc.property(accountArb, modelArb, holdsArb, (instanceId, model, others) => {
      const mine = others.filter((hold) => hold.instanceId === instanceId);
      const foreign = others.filter((hold) => hold.instanceId !== instanceId);
      if (mine.length === 0) {
        expect(holdForModel(foreign, instanceId, model), JSON.stringify(foreign)).toBeNull();
        expect(holdForModel(foreign, instanceId, undefined), JSON.stringify(foreign)).toBeNull();
      }
      for (const other of ACCOUNTS.filter((account) => account !== instanceId)) {
        const foreignOnly = foreign.filter((hold) => hold.instanceId === other);
        expect(holdForModel(foreignOnly, instanceId, model), JSON.stringify(foreignOnly)).toBeNull();
      }
    }), { numRuns: 200 });
  });

  it("gives the one-model hold of this account and this model only", () => {
    fc.assert(fc.property(accountArb, modelArb, holdsArb, (instanceId, model, others) => {
      const single: AccountHoldMark = { instanceId, model, kind: "refused" };
      // Noise that must not answer for this model: a one-model hold on
      // another account. A wide hold of this account would win by rule, so
      // this property is about the one-model lookup alone.
      const noise = others.filter((hold) => hold.instanceId !== instanceId && hold.model !== undefined);
      const holds = [single, ...noise];
      const found = holdForModel(holds, instanceId, model);
      expect(found, JSON.stringify(holds)).toBe(single);
      const other = MODELS.find((candidate) => candidate !== model)!;
      // The same list without this model's own hold: another model's hold is
      // not this model's.
      const without = holds.filter((hold) => hold !== single);
      expect(holdForModel(without, instanceId, model), JSON.stringify(without)).toBeNull();
      expect(holdForModel(without, instanceId, other), JSON.stringify(without)).toBeNull();
    }), { numRuns: 200 });
  });
});