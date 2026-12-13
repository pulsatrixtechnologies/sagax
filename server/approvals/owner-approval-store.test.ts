import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { OwnerApprovalStore } from "./owner-approval-store.ts";

it("never persists part of a multi-skill approval if a later rule fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "skill-rules-"));
  try {
    const file = join(dir, "rules.json");
    const store = new OwnerApprovalStore(file);
    const rule = { ownerId: "owner", botId: "bot", tool: "sagax:skill", scope: { skill: "alpha" },
      behavior: "allow" as const, description: "Enable alpha" };
    const scope = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [String(i), "value"]));
    expect(() => store.addMany([rule, { ...rule, scope }])).toThrow(/scope/);
    expect(store.rulesOf("owner")).toEqual([]);
    expect(new OwnerApprovalStore(file).rulesOf("owner")).toEqual([]);
    store.addMany([rule, { ...rule, scope: { skill: "beta" } }]);
    expect(new OwnerApprovalStore(file).rulesOf("owner").map(item => item.scope.skill)).toEqual(["alpha", "beta"]);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
