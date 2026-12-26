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

it("keeps the creation hint separate from exact scope and editable words", () => {
  const dir = mkdtempSync(join(tmpdir(), "routine-rules-"));
  try {
    const file = join(dir, "rules.json");
    const store = new OwnerApprovalStore(file);
    const rule = { ownerId: "owner", botId: "bot", tool: "sagax:routine", from: "unproven" as const,
      behavior: "allow" as const, scope: { source: "text", call: "first" }, description: "Create the routine “Morning”" };
    store.add(rule);
    store.add({ ...rule, scope: { ...rule.scope, call: "second" }, description: "Créer la routine « Bilan »" });
    store.add({ ...rule, scope: { ...rule.scope, call: "third" }, description: "Pause the routine" });
    const saved = store.add({ ...rule, scope: { ...rule.scope, call: "fourth" }, createsRoutine: false });
    store.update("owner", saved.id, { description: "Create routines" });
    const reloaded = new OwnerApprovalStore(file).rulesOf("owner");
    expect(reloaded.map(row => row.createsRoutine)).toEqual([true, true, false, false]);
    expect(reloaded[0]?.scope).toEqual(rule.scope);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
