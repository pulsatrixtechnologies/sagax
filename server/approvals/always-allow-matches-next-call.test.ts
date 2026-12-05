import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { callFacts, candidateWhen, evaluateCustomRules, modelCustomDecision, type CustomRule } from "../../shared/custom-rules.ts";
import { CustomRuleStore } from "../rules/custom-rules-store.ts";
import { OwnerApprovalStore } from "./owner-approval-store.ts";
import { cardRuleCandidate, ownerDecision, type OwnerRule } from "./owner-approval.ts";

const botId = "bot-nimbus";
const ownerId = "ada@example.com";
const input = JSON.stringify({ text: "Demo entry" });
const cursor = "cursor__user-Nimbus-create_5fentries___6";
const canonicalTool = "nimbus__create_entries";

const names = {
  "Cursor with a new suffix": "cursor__user-Nimbus-create_5fentries___19",
  "Cursor with an MCP prefix and different casing": "mcp__CURSOR__USER-nimbus-CREATE_5FENTRIES___42",
  "Claude Code": "mcp__Nimbus__create_entries",
  "Codex": "Nimbus__create_entries",
  "ACP": "nimbus__create_entries",
  "Pi": "NIMBUS__create_entries",
};

const factsOf = (mcpTool: string) => callFacts({ tool: "other", mcpTool, input });
const customRule = (when: string): CustomRule => ({
  id: "crule_demo", ownerId, botId, when, behavior: "allow",
  riskScope: factsOf(cursor).risks, enabled: true, createdAt: 0, updatedAt: 0,
});

describe("Always allow matches the next MCP call", () => {
  it.each(Object.entries(names))("saves one identity for Cursor and %s in both directions", (_engine, tool) => {
    for (const [first, next] of [[cursor, tool], [tool, cursor]] as const) {
      const candidate = cardRuleCandidate({ tool: first, input }, {});
      expect(candidate.tool).toBe(canonicalTool);
      const rule: OwnerRule = { ...candidate, id: "rule_demo", ownerId, botId, behavior: "allow", createdAt: 0, updatedAt: 0 };
      expect(ownerDecision({ mode: "approval", rules: [rule], call: { ownerId, botId, tool: next, input } })).toMatchObject({
        kind: "allow", source: "owner-rule",
      });

      const when = candidateWhen(factsOf(first), "en");
      expect(when).toBe("changes with `nimbus__create_entries`");
      expect(evaluateCustomRules([customRule(when)], factsOf(next), { botId }).kind).toBe("allow");
    }
  });

  it("still applies previously saved gateway names and keeps other tools and servers separate", () => {
    const previous = "cursor__user-nimbus-create_5fentries___6";
    const custom = customRule(`changes with \`${previous}\``);
    const owner: OwnerRule = {
      ...cardRuleCandidate({ tool: cursor, input }, {}), id: "rule_legacy", ownerId, botId,
      tool: previous, behavior: "allow", createdAt: 0, updatedAt: 0,
    };
    const decision = (tool: string, who = ownerId) => ownerDecision({
      mode: "approval", rules: [owner], call: { ownerId: who, botId, tool, input },
    });
    expect(decision(names.ACP).kind).toBe("allow");
    expect(evaluateCustomRules([custom], factsOf(names.ACP), { botId }).kind).toBe("allow");
    for (const unrelated of ["cursor__user-Cirrus-create_5fentries___6", "cursor__user-Nimbus-update_5fentries___6"]) {
      expect(decision(unrelated).kind).toBe("card");
      const facts = factsOf(unrelated);
      const local = evaluateCustomRules([custom], facts, { botId });
      expect(local.kind).toBe("none");
      expect(modelCustomDecision(local, [custom], facts, '{"decision":"allow","rule":"R1"}').kind).toBe("none");
    }
    expect(decision(names.ACP, "bea@example.com").kind).toBe("card");
  });

  it("publishes a rule to its bot and person only after it is saved", () => {
    const dir = mkdtempSync(join(tmpdir(), "nimbus-approval-"));
    const ownerFile = join(dir, "owner-rules.json");
    const customFile = join(dir, "custom-rules.json");
    try {
      const owner = new OwnerApprovalStore(ownerFile);
      const custom = new CustomRuleStore(customFile);
      const ownerInput = { ...cardRuleCandidate({ tool: cursor, input }, {}), tool: cursor, ownerId, botId, behavior: "allow" as const };
      const customInput = customRule(candidateWhen(factsOf(cursor), "en"));
      // Make the atomic rename fail after both stores have loaded.
      mkdirSync(ownerFile);
      mkdirSync(customFile);
      expect(() => owner.add(ownerInput)).toThrow();
      expect(() => custom.add(customInput)).toThrow();
      expect(owner.rulesOf(ownerId, botId)).toEqual([]);
      expect(custom.rulesOf(ownerId, botId)).toEqual([]);
      rmSync(ownerFile, { recursive: true });
      rmSync(customFile, { recursive: true });

      expect(owner.add(ownerInput).tool).toBe(canonicalTool);
      custom.add(customInput);
      const savedOwner = new OwnerApprovalStore(ownerFile);
      const savedCustom = new CustomRuleStore(customFile);
      expect(savedOwner.rulesOf(ownerId, botId)).toHaveLength(1);
      expect(savedCustom.rulesOf(ownerId, botId)).toHaveLength(1);
      for (const store of [savedOwner, savedCustom]) {
        expect(store.rulesOf("bea@example.com", botId)).toEqual([]);
        expect(store.rulesOf(ownerId, "bot-cirrus")).toEqual([]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["deny", "ask"] as const)("organization %s wins over a person's Always allow", (behavior) => {
    const personal = customRule(candidateWhen(factsOf(cursor), "en"));
    const org = { ...customRule("tool nimbus__create_entries"), id: "orule_demo", org: true as const, botId: null, behavior, riskScope: [] };
    expect(evaluateCustomRules([personal, org], factsOf(names.ACP), { botId })).toEqual({ kind: behavior, rule: org });
  });
});
