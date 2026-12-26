// The store of a person's own approval rules (server/rules/custom-rules-store.ts):
// what an account deletion removes stays out of every later save.
import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

import { setOrgApprovalPolicySource } from "./custom-rules-org.ts";
import { CustomRuleStore } from "./custom-rules-store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  setOrgApprovalPolicySource(null);
});

it("keeps a deleted account's rules out of every later save", () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-custom-rules-forget-"));
  dirs.push(dir);
  const file = join(dir, "custom-approval-rules.json");
  const store = new CustomRuleStore(file);
  const rule = (ownerId: string, when: string) => ({ ownerId, botId: null, when, behavior: "ask" as const, riskScope: [] });
  for (const owner of ["gone-1", "gone-2", "stays"]) store.add(rule(owner, `words of ${owner}`));
  const onDisk = () => readFileSync(file, "utf8");

  store.forgetPerson("gone-1");
  expect([onDisk().includes("gone-1"), store.ownRulesOf("gone-1")]).toEqual([false, []]);
  // an ordinary save of someone who stays, then the next deletion: neither writes them back
  const added = store.add(rule("stays", "paying an invoice"));
  expect(onDisk()).not.toContain("gone-1");
  store.forgetPerson(" Gone-2 ");
  expect(store.remove("stays", added.id)).toBe(true);
  expect([onDisk().includes("gone-1"), onDisk().includes("gone-2")]).toEqual([false, false]);
  // and a start reads a file that names neither
  const again = new CustomRuleStore(file);
  expect([again.ownRulesOf("gone-1"), again.ownRulesOf("gone-2"), again.ownRulesOf("stays").map((row) => row.when)]).toEqual([[], [], ["words of stays"]]);
});

it.skipIf(process.platform === "win32")("removes a deleted account at the next try when the file could not be written", () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-custom-rules-retry-"));
  dirs.push(dir);
  const file = join(dir, "custom-approval-rules.json");
  const store = new CustomRuleStore(file);
  for (const owner of ["gone", "stays"]) store.add({ ownerId: owner, botId: null, when: `words of ${owner}`, behavior: "ask", riskScope: [] });
  chmodSync(dir, 0o555);
  try {
    expect(() => store.forgetPerson("gone")).toThrow();
  } finally {
    chmodSync(dir, 0o755);
  }
  expect(readFileSync(file, "utf8")).toContain("words of gone");
  store.forgetPerson("gone");
  expect((JSON.parse(readFileSync(file, "utf8")) as { rules: Array<{ ownerId: string }> }).rules.map((row) => row.ownerId)).toEqual(["stays"]);
});
