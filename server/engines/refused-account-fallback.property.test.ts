// [Part of #6173] Property tests for the rules behind the fixes that moved an
// unattended turn off a refused account: what leaves the turn as it is, which
// fallback is the next model, and which card the owner sees. Generated inputs
// only; the one-input regression cases stay in refused-account-fallback.test.ts.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { accountHoldsFrom, holdForModel, runsOnNoAccount } from "../../shared/account-hold.ts";
import { moveUnattendedRefusedAccount, type AccountChoice } from "./refused-account-fallback.ts";

const ACCOUNTS = ["acct-a", "acct-b", "acct-c", "acct-d"];
const MODELS = ["m1", "m2", "m3"];

const accountChoice: fc.Arbitrary<AccountChoice> = fc.record({
  instanceId: fc.constantFrom(...ACCOUNTS),
  model: fc.constantFrom(...MODELS),
});

interface Input {
  unattended: boolean;
  selection: AccountChoice;
  backups: AccountChoice[];
  excluded: Array<{ instanceId: string; model?: string; reason: "refused" }>;
  refusals: Array<{ engine: string; cause: "signed_out" | "credits" | "usage_limit" }>;
  alreadyMoved?: boolean;
  orgAccount?: boolean;
}

const inputArbitrary: fc.Arbitrary<Input> = fc.record({
  unattended: fc.boolean(),
  selection: accountChoice,
  backups: fc.array(accountChoice),
  excluded: fc.array(fc.record({
    instanceId: fc.constantFrom(...ACCOUNTS),
    model: fc.option(fc.constantFrom(...MODELS), { nil: undefined }),
    reason: fc.constant("refused" as const),
  })),
  refusals: fc.array(fc.record({
    engine: fc.constantFrom(...ACCOUNTS),
    cause: fc.constantFrom("signed_out" as const, "credits" as const, "usage_limit" as const),
  })),
  alreadyMoved: fc.option(fc.boolean(), { nil: undefined }),
  orgAccount: fc.option(fc.boolean(), { nil: undefined }),
});

/** The holds the rules read, computed here from the input instead of from
 * accountHoldsFrom: an exclusion with reason "refused" holds the model when
 * it names one, and the whole account when it names none; a credits refusal
 * holds the whole account; a signed_out refusal holds the whole account, since
 * these inputs never list stillOffered. A usage_limit refuses nothing. */
function holdsOf(input: Input): Array<{ instanceId: string; kind: string; model?: string }> {
  const out: Array<{ instanceId: string; kind: string; model?: string }> = [];
  const seen = new Set<string>();
  const add = (mark: { instanceId: string; kind: string; model?: string }) => {
    const id = `${mark.instanceId}\0${mark.model ?? ""}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(mark);
  };
  for (const row of input.excluded) add({ instanceId: row.instanceId, kind: "refused", ...(row.model ? { model: row.model } : {}) });
  for (const refusal of input.refusals) {
    if (refusal.cause === "usage_limit") continue;
    add({ instanceId: refusal.engine, kind: refusal.cause === "credits" ? "credits" : "disconnected" });
  }
  return out;
}

// The mirror above and the expected move below answer for ids the generated
// inputs use: "m1" to "m3" plain, no "::" computer row and no local flag, so
// runsOnNoAccount is false for every one of them and the account-wide hold
// covers every model of its account, exactly as the comment says. The
// generated shapes are pinned so a future id shape that reads as a computer
// model fails here first, not silently inside a property.
it("the generated models are plain ids no account hold steps aside for", () => {
  for (const model of MODELS) expect(runsOnNoAccount(model)).toBe(false);
  expect(MODELS.some((model) => model.includes("::"))).toBe(false);
});

/** What the rules ask for, spelled out from the input. Null: the turn stays. */
function expectedMove(input: Input): null | {
  engineId: string;
  kind: string;
  cause: string;
  selection?: AccountChoice;
} {
  if (!input.unattended || input.alreadyMoved === true || input.orgAccount === true) return null;
  const holds = holdsOf(input);
  // A whole-account hold wins over a model hold, the same reading
  // holdForModel makes.
  const hold = holds.find((item) => item.instanceId === input.selection.instanceId && item.model === undefined)
    ?? holds.find((item) => item.instanceId === input.selection.instanceId && item.model === input.selection.model);
  if (!hold) return null;
  const selection = input.backups.find((candidate) => {
    if (candidate.instanceId === input.selection.instanceId && candidate.model === input.selection.model) return false;
    // A whole-account hold covers every model of that account.
    if (hold.model === undefined && candidate.instanceId === hold.instanceId) return false;
    return !holds.some((item) => item.instanceId === candidate.instanceId
      && (item.model === undefined || item.model === candidate.model));
  });
  return {
    engineId: hold.instanceId,
    kind: hold.kind,
    cause: hold.kind === "credits" ? "credits" : "signed_out",
    ...(selection ? { selection: { instanceId: selection.instanceId, model: selection.model } } : {}),
  };
}

describe("the next model after a refusal (#6173)", () => {
  it("never throws on a generated input", () => {
    fc.assert(fc.property(inputArbitrary, (input) => {
      moveUnattendedRefusedAccount(input);
    }));
  });

  it("leaves the turn as it is when nobody can pick, it already moved, or it is an organization account", () => {
    fc.assert(fc.property(inputArbitrary, (input) => {
      if (!input.unattended || input.alreadyMoved === true || input.orgAccount === true) {
        expect(moveUnattendedRefusedAccount(input)).toBeNull();
      }
    }));
  });

  it("leaves the turn as it is when no hold covers the selection", () => {
    fc.assert(fc.property(inputArbitrary, (input) => {
      const holds = accountHoldsFrom({ excluded: input.excluded, refusals: input.refusals });
      if (!holdForModel(holds, input.selection.instanceId, input.selection.model)) {
        expect(moveUnattendedRefusedAccount(input)).toBeNull();
      }
    }));
  });

  it("returns the first usable fallback: in the list, not the refused selection, uncovered, and off the whole-account hold", () => {
    fc.assert(fc.property(inputArbitrary, (input) => {
      const move = moveUnattendedRefusedAccount(input);
      const holds = accountHoldsFrom({ excluded: input.excluded, refusals: input.refusals });
      const expected = expectedMove(input);
      // The production rules and the spelled-out rules agree.
      expect(move).toEqual(expected);
      const hold = holdForModel(holds, input.selection.instanceId, input.selection.model);
      if (!hold) {
        // No hold covers the selection: the turn stays as it is.
        expect(move).toBeNull();
        return;
      }
      if (!move) return;
      if (move.selection) {
        const chosen = move.selection;
        expect(input.backups).toContainEqual(chosen);
        expect(chosen).not.toEqual(input.selection);
        expect(holdForModel(holds, chosen.instanceId, chosen.model)).toBeNull();
        if (!hold.model) {
          expect(chosen.instanceId).not.toBe(hold.instanceId);
        }
      } else {
        // Nothing usable: no fallback in the list passes all the rules.
        for (const candidate of input.backups) {
          const sameAsSelection = candidate.instanceId === input.selection.instanceId
            && candidate.model === input.selection.model;
          const offWholeAccount = hold.model !== undefined || candidate.instanceId !== hold.instanceId;
          const uncovered = holdForModel(holds, candidate.instanceId, candidate.model) === null;
          expect(sameAsSelection || !offWholeAccount || !uncovered).toBe(true);
        }
      }
    }));
  });

  it("shows credits only for a credits hold, and names the refused account", () => {
    fc.assert(fc.property(inputArbitrary, (input) => {
      const move = moveUnattendedRefusedAccount(input);
      if (!move) return;
      const holds = accountHoldsFrom({ excluded: input.excluded, refusals: input.refusals });
      const hold = holdForModel(holds, input.selection.instanceId, input.selection.model);
      expect(move.engineId).toBe(hold?.instanceId);
      expect(move.kind).toBe(hold?.kind);
      expect(move.cause === "credits").toBe(hold?.kind === "credits");
    }));
  });

  it("never lets a usage limit change the result", () => {
    fc.assert(fc.property(inputArbitrary, (input) => {
      const base = moveUnattendedRefusedAccount(input);
      const withLimits = moveUnattendedRefusedAccount({
        ...input,
        refusals: [
          ...input.refusals,
          { engine: input.selection.instanceId, cause: "usage_limit" },
          ...input.backups.map((backup) => ({ engine: backup.instanceId, cause: "usage_limit" as const })),
        ],
      });
      expect(withLimits).toEqual(base);
    }));
  });
});