import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

it("does not infer routine creation from an edited legacy description", () => {
  const dir = mkdtempSync(join(tmpdir(), "routine-rules-"));
  try {
    const file = join(dir, "rules.json");
    const rule = { id: "edited", ownerId: "owner", botId: "bot", tool: "sagax:routine", from: "unproven",
      behavior: "allow", scope: { source: "text", call: "digest" }, description: "Create the routine “Morning”",
      createdAt: 1, updatedAt: 2 };
    writeFileSync(file, JSON.stringify({ version: 1, rules: [rule], modes: {}, defaults: {} }));
    expect(new OwnerApprovalStore(file).rulesOf("owner")[0]?.createsRoutine).toBe(false);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

it("keeps a deleted account's rules, modes and default out of every later save", () => {
  const dir = mkdtempSync(join(tmpdir(), "owner-rules-forget-"));
  try {
    const file = join(dir, "owner-approvals.json");
    // a mode of an earlier release, one for each
    const mode = (ownerId: string) => ({ mode: "auto", ownerId, at: 1 });
    writeFileSync(file, JSON.stringify({ version: 1, rules: [], modes: { "bot-1": mode("gone-1"), "bot-2": mode("gone-2"), "bot-3": mode("stays") }, defaults: {} }));
    const store = new OwnerApprovalStore(file);
    const rule = (ownerId: string, skill: string) => ({ ownerId, botId: null, tool: "sagax:skill", scope: { skill }, behavior: "allow" as const, description: `Enable ${skill}` });
    for (const owner of ["gone-1", "gone-2", "stays"]) {
      store.add(rule(owner, "alpha"));
      store.setDefaultMode(owner, "auto");
    }
    const onDisk = () => readFileSync(file, "utf8");
    store.forgetPerson("gone-1");
    expect([onDisk().includes("gone-1"), store.rulesOf("gone-1"), store.defaultMode("gone-1")]).toEqual([false, [], undefined]);
    // an ordinary save of someone who stays, then the next deletion: neither writes them back
    store.add(rule("stays", "beta"));
    expect(onDisk()).not.toContain("gone-1");
    store.forgetPerson(" Gone-2 ");
    store.setDefaultMode("stays", "ask");
    expect([onDisk().includes("gone-1"), onDisk().includes("gone-2")]).toEqual([false, false]);
    expect(Object.keys(JSON.parse(onDisk()).modes)).toEqual(["bot-3"]);
    // and a start reads a file that names neither
    const again = new OwnerApprovalStore(file);
    expect([again.rulesOf("gone-1"), again.rulesOf("gone-2"), again.defaultMode("gone-1"), again.defaultMode("gone-2")]).toEqual([[], [], undefined, undefined]);
    expect([again.rulesOf("stays").map((item) => item.scope.skill), again.defaultMode("stays")]).toEqual([["alpha", "beta"], "ask"]);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

it.skipIf(process.platform === "win32")("removes a deleted account at the next try when the file could not be written", () => {
  const dir = mkdtempSync(join(tmpdir(), "owner-rules-retry-"));
  try {
    const file = join(dir, "owner-approvals.json");
    const store = new OwnerApprovalStore(file);
    store.setDefaultMode("gone", "auto");
    store.setDefaultMode("stays", "auto");
    chmodSync(dir, 0o555);
    try {
      expect(() => store.forgetPerson("gone")).toThrow();
    } finally {
      chmodSync(dir, 0o755);
    }
    expect(readFileSync(file, "utf8")).toContain("gone");
    store.forgetPerson("gone");
    expect(JSON.parse(readFileSync(file, "utf8")).defaults).toEqual({ stays: "auto" });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
